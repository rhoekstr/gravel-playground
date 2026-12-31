// Cuts a road map of the whole United States into the small tiles the page loads.
//
//   tiles ROADS.osm.pbf PLACES.tsv OUT_FOLDER [west south east north]
//
// ROADS is OpenStreetMap, already filtered to ways with a highway tag. PLACES has one line per place
// or group of people: kind, longitude, latitude, furthest meters to a road, then anything to keep.
// Speeds, distances and one-way rules are Gravel's (gravel/datasets/osm_graph.h), so a trip takes as
// long here as it does there. Everything between two junctions is one road.
//
// Each tile is written uncompressed as OUT/x_y.bin; finish.py adds the words and compresses them.
#include <gravel/core/geo_math.h>
#include <gravel/datasets/osm_graph.h>

#include <osmium/handler.hpp>
#include <osmium/io/any_input.hpp>
#include <osmium/visitor.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

using u32 = uint32_t;
using u64 = uint64_t;
using i64 = int64_t;

namespace {
constexpr double kTile = 0.25;             // degrees
constexpr u32 kNone = 0xffffffff;
constexpr u32 kFragment = 100;             // fewer junctions and bends than this is a drawing gap

const auto kStart = std::chrono::steady_clock::now();
template <class... T>
void say(T... words) {
    std::printf("[%.0fs]", std::chrono::duration<double>(std::chrono::steady_clock::now() - kStart).count());
    ((std::cout << ' ' << words), ...);
    std::cout << std::endl;
}

template <class F>
void parallel(size_t count, F&& work, unsigned threads = 8) {
    std::atomic<size_t> next{0};
    const size_t step = std::max<size_t>(1, std::min<size_t>(20000, count / (threads * 8) + 1));
    std::vector<std::thread> pool;
    for (unsigned t = 0; t < threads; ++t)
        pool.emplace_back([&] {
            for (size_t from; (from = next.fetch_add(step)) < count;)
                for (size_t i = from; i < std::min(count, from + step); ++i) work(i);
        });
    for (auto& t : pool) t.join();
}

struct Way {
    u64 first;    // into refs
    u32 count, name;
    float speed;  // km/h
    uint8_t kind, oneway;
};

int kind_of(const std::string& h) {
    static const std::map<std::string, int> kinds = {
        {"motorway", 0}, {"trunk", 0}, {"primary", 0}, {"motorway_link", 0}, {"trunk_link", 0},
        {"secondary", 1}, {"tertiary", 1}, {"primary_link", 1}, {"secondary_link", 1}, {"tertiary_link", 1},
        {"service", 3}};
    const auto it = kinds.find(h);
    return it == kinds.end() ? 2 : it->second;
}

struct Ways : osmium::handler::Handler {
    std::unordered_map<std::string, double> speeds = gravel::SpeedProfile::car();
    std::vector<Way> ways;
    std::vector<i64> refs;
    std::vector<std::string> names{""};
    std::unordered_map<std::string, u32> spell{{"", 0}};

    void way(const osmium::Way& w) {
        const char* highway = w.tags()["highway"];
        if (!highway) return;
        const auto speed = speeds.find(highway);
        if (speed == speeds.end()) return;
        if (const char* service = w.tags()["service"]; service && !std::strcmp(highway, "service"))
            for (const char* skip : {"driveway", "parking_aisle", "drive-through"})
                if (!std::strcmp(service, skip)) return;
        const std::string h = highway, one = w.tags()["oneway"] ? w.tags()["oneway"] : "";
        const char* name = w.tags()["name"];
        if (!name) name = w.tags()["ref"];
        if (!name) name = "";
        const auto [it, fresh] = spell.try_emplace(name, u32(names.size()));
        if (fresh) names.push_back(name);
        ways.push_back({refs.size(), 0, it->second, float(speed->second), uint8_t(kind_of(h)),
                        uint8_t(one == "yes" || one == "1" || one == "true" || h == "motorway" || h == "motorway_link")});
        for (const auto& n : w.nodes())
            if (refs.size() == ways.back().first || refs.back() != n.ref()) refs.push_back(n.ref());
        ways.back().count = u32(refs.size() - ways.back().first);
    }
};

struct Nodes : osmium::handler::Handler {
    const std::vector<i64>& ids;
    std::vector<int32_t>&lat, &lon;
    size_t at = 0;
    Nodes(const std::vector<i64>& i, std::vector<int32_t>& a, std::vector<int32_t>& o) : ids(i), lat(a), lon(o) {}
    void node(const osmium::Node& n) {  // both lists are in order of id
        while (at < ids.size() && ids[at] < n.id()) ++at;
        if (at < ids.size() && ids[at] == n.id()) { lat[at] = n.location().y(); lon[at] = n.location().x(); }
    }
};

struct Bytes {
    std::string data;
    void whole(u64 v) { while (v > 127) { data += char(v | 128); v >>= 7; } data += char(v); }
    void sign(i64 v) { whole((u64(v) << 1) ^ u64(v >> 63)); }
};

struct Segment {
    std::vector<u32> path;
    std::vector<float> speeds;  // km/h of each piece, only where they differ
    double seconds;
    uint8_t oneway;
};
struct Road { u32 name, first, count; uint8_t kind; };  // first, count: into a tile's segments
struct Tile { std::vector<Segment> segments; std::vector<Road> roads; };
struct Place { std::string kind, rest; double lon, lat, reach; };
}  // namespace

int main(int argc, char** argv) {
    const std::string pbf = argv[1], places_file = argv[2], out = argv[3];
    double box[4] = {-180, 17, -60, 72};
    for (int i = 0; i < 4 && argc > 4 + i; ++i) box[i] = std::stod(argv[4 + i]);
    std::filesystem::create_directories(out);

    Ways w;
    {
        osmium::io::Reader reader(pbf, osmium::osm_entity_bits::way);
        osmium::apply(reader, w);
    }
    say(w.ways.size(), "ways", w.refs.size(), "points", w.names.size(), "names");
    std::vector<i64> ids = w.refs;
    std::sort(ids.begin(), ids.end());
    ids.erase(std::unique(ids.begin(), ids.end()), ids.end());
    const size_t n = ids.size();
    std::vector<int32_t> lat(n, INT32_MAX), lon(n, INT32_MAX);
    {
        osmium::io::Reader reader(pbf, osmium::osm_entity_bits::node);
        Nodes nodes(ids, lat, lon);
        osmium::apply(reader, nodes);
    }
    std::vector<u32> ref(w.refs.size());
    parallel(ref.size(), [&](size_t i) { ref[i] = u32(std::lower_bound(ids.begin(), ids.end(), w.refs[i]) - ids.begin()); });
    std::vector<i64>().swap(w.refs);
    std::vector<i64>().swap(ids);
    say(n, "nodes");
    const auto coord = [&](u32 v) { return gravel::Coord{lat[v] / 1e7, lon[v] / 1e7}; };

    // How many pieces of road meet at each node, and which way the one-way ones run.
    std::vector<uint8_t> meet(n), leave(n), arrive(n);
    struct Link { u32 to, way; };  // the pieces at a node, for following a road through it
    std::vector<u64> start(n + 1);
    const auto pieces = [&](auto&& use) {
        for (u32 k = 0; k < w.ways.size(); ++k)
            for (u64 i = w.ways[k].first; i + 1 < w.ways[k].first + w.ways[k].count; ++i)
                if (lat[ref[i]] != INT32_MAX && lat[ref[i + 1]] != INT32_MAX) use(ref[i], ref[i + 1], k);
    };
    const auto up = [](uint8_t& v) { if (v < 255) ++v; };
    pieces([&](u32 a, u32 b, u32 k) {
        up(meet[a]); up(meet[b]);
        if (w.ways[k].oneway) { up(leave[a]); up(arrive[b]); }
        ++start[a + 1]; ++start[b + 1];
    });
    for (size_t i = 0; i < n; ++i) start[i + 1] += start[i];
    std::vector<Link> links(start[n]);
    {
        std::vector<u64> next(start.begin(), start.end() - 1);
        pieces([&](u32 a, u32 b, u32 k) { links[next[a]++] = {b, k << 1}; links[next[b]++] = {a, k << 1 | 1}; });
    }
    std::vector<uint8_t> used(links.size());
    say(links.size() / 2, "pieces");

    // Roads: everything from one junction (or dead end) to the next.
    const auto tile_of = [&](u32 v) {
        return std::pair<int, int>(int(std::floor(lon[v] / 1e7 / kTile)), int(std::floor(lat[v] / 1e7 / kTile)));
    };
    std::map<std::pair<int, int>, Tile> tiles;
    size_t road_count = 0;
    const auto take = [&](u32 from, u64 link) {
        std::vector<u32> path{from}, ways;
        std::vector<uint8_t> backward;
        u32 at = from;
        for (u64 l = link;;) {
            const Link here = links[l];
            used[l] = 1;
            for (u64 m = start[here.to]; m < start[here.to + 1]; ++m)  // the same piece from its other end
                if (!used[m] && links[m].to == at && links[m].way == (here.way ^ 1)) { used[m] = 1; break; }
            ways.push_back(here.way >> 1);
            backward.push_back(here.way & 1);
            at = here.to;
            path.push_back(at);
            if (meet[at] != 2 || at == from) break;
            u64 onward = start[at];
            while (onward < start[at + 1] && used[onward]) ++onward;
            if (onward == start[at + 1]) break;
            l = onward;
        }
        ++road_count;
        // One segment for as long as the direction of traffic stays the same.
        Tile& tile = tiles[tile_of(from)];
        Road road{0, u32(tile.segments.size()), 0, 3};
        std::map<u32, double> names;
        double by_kind[4] = {};
        const auto flow = [&](size_t i) { return !w.ways[ways[i]].oneway ? 0 : backward[i] ? 2 : 1; };
        for (size_t i = 0; i < ways.size();) {
            const int way = flow(i);
            Segment s{{path[i]}, {}, 0, uint8_t(way != 0)};
            for (; i < ways.size() && flow(i) == way; ++i) {
                const Way& k = w.ways[ways[i]];
                const double meters = gravel::haversine_meters(coord(path[i]), coord(path[i + 1]));
                s.seconds += meters / (k.speed / 3.6);
                names[k.name] += meters + 1e-6;
                by_kind[k.kind] += meters + 1e-6;
                s.path.push_back(path[i + 1]);
                s.speeds.push_back(k.speed);
            }
            if (std::all_of(s.speeds.begin(), s.speeds.end(), [&](float v) { return v == s.speeds[0]; })) std::vector<float>().swap(s.speeds);
            if (way == 2) { std::reverse(s.path.begin(), s.path.end()); std::reverse(s.speeds.begin(), s.speeds.end()); }
            tile.segments.push_back(std::move(s));
            ++road.count;
        }
        double most = -1;
        for (const auto& [name, meters] : names) if (meters > most) { most = meters; road.name = name; }
        road.kind = uint8_t(std::max_element(by_kind, by_kind + 4) - by_kind);
        tile.roads.push_back(road);
    };
    for (u32 v = 0; v < n; ++v)
        if (meet[v] != 2) for (u64 l = start[v]; l < start[v + 1]; ++l) if (!used[l]) take(v, l);
    for (u32 v = 0; v < n; ++v)  // loops with no junction
        for (u64 l = start[v]; l < start[v + 1]; ++l) if (!used[l]) take(v, l);
    std::vector<Link>().swap(links);
    std::vector<uint8_t>().swap(used);
    std::vector<u64>().swap(start);
    std::vector<u32>().swap(ref);
    say(road_count, "roads in", tiles.size(), "tiles");

    // Which segments a place may be attached to: ones you can both reach and leave, on a network of
    // some size. That is one large strongly connected piece per road network.
    std::vector<u32> number(n, kNone);
    u32 ends = 0;
    size_t segment_count = 0;
    for (auto& [key, tile] : tiles)
        for (auto& s : tile.segments) {
            for (u32 v : {s.path.front(), s.path.back()}) if (number[v] == kNone) number[v] = ends++;
            ++segment_count;
        }
    std::vector<u32> heads(ends + 1), size(ends, 1), whole(ends);
    std::vector<uint8_t> shared(ends);  // in more than one tile
    std::vector<u32> targets;
    {
        std::vector<int> seen(ends, -1);
        int t = 0;
        for (auto& [key, tile] : tiles) {
            for (auto& s : tile.segments)
                for (u32 v : {number[s.path.front()], number[s.path.back()]}) {
                    if (seen[v] >= 0 && seen[v] != t) shared[v] = 1;
                    seen[v] = t;
                }
            ++t;
        }
        const auto arcs = [&](auto&& use) {
            for (auto& [key, tile] : tiles) for (auto& s : tile.segments) {
                const u32 a = number[s.path.front()], b = number[s.path.back()];
                use(a, b, s);
                if (!s.oneway) use(b, a, s);
            }
        };
        arcs([&](u32 a, u32, Segment&) { ++heads[a + 1]; });
        for (u32 i = 0; i < ends; ++i) heads[i + 1] += heads[i];
        targets.resize(heads[ends]);
        auto next = heads;
        arcs([&](u32 a, u32 b, Segment&) { targets[next[a]++] = b; });
    }
    std::vector<u32> piece(ends, kNone), low(ends), order(ends, kNone);
    {
        std::vector<u32> stack, at(heads.begin(), heads.end() - 1), walk;
        std::vector<uint8_t> on(ends);
        u32 count = 0, clock = 0;
        for (u32 root = 0; root < ends; ++root) {
            if (order[root] != kNone) continue;
            walk.push_back(root);
            while (!walk.empty()) {
                const u32 v = walk.back();
                if (order[v] == kNone) { order[v] = low[v] = clock++; stack.push_back(v); on[v] = 1; }
                bool deeper = false;
                while (at[v] < heads[v + 1]) {
                    const u32 t = targets[at[v]++];
                    if (order[t] == kNone) { walk.push_back(t); deeper = true; break; }
                    if (on[t]) low[v] = std::min(low[v], order[t]);
                }
                if (deeper) continue;
                walk.pop_back();
                if (!walk.empty()) low[walk.back()] = std::min(low[walk.back()], low[v]);
                if (low[v] == order[v]) {
                    for (u32 t = kNone; t != v;) { t = stack.back(); stack.pop_back(); on[t] = 0; piece[t] = count; }
                    ++count;
                }
            }
        }
        std::vector<u32> total(count);
        for (u32 v = 0; v < ends; ++v) ++total[piece[v]];
        for (auto& [key, tile] : tiles) for (auto& s : tile.segments) {
            const u32 a = number[s.path.front()], b = number[s.path.back()];
            if (piece[a] == piece[b]) total[piece[a]] += u32(s.path.size()) - 2;
        }
        for (u32 v = 0; v < ends; ++v) whole[v] = total[piece[v]];
        say(segment_count, "segments,", ends, "ends,", count, "pieces");
    }
    const auto usable = [&](const Segment& s) {
        const u32 a = number[s.path.front()], b = number[s.path.back()];
        return piece[a] == piece[b] && whole[a] >= kFragment;
    };

    // Drop scraps of road that touch nothing: no place can be attached to them.
    {
        std::vector<u32> parent(ends);
        for (u32 i = 0; i < ends; ++i) parent[i] = i;
        const auto root = [&](u32 v) { while (parent[v] != v) v = parent[v] = parent[parent[v]]; return v; };
        for (auto& [key, tile] : tiles) for (auto& s : tile.segments) parent[root(number[s.path.front()])] = root(number[s.path.back()]);
        std::vector<u32> total(ends);
        for (u32 v = 0; v < ends; ++v) ++total[root(v)];
        for (auto& [key, tile] : tiles) for (auto& s : tile.segments) total[root(number[s.path.front()])] += u32(s.path.size()) - 2;
        size_t dropped = 0;
        for (auto& [key, tile] : tiles) {
            Tile kept;
            for (const Road& r : tile.roads) {
                if (total[root(number[tile.segments[r.first].path.front()])] < kFragment) { ++dropped; continue; }
                Road moved = r;
                moved.first = u32(kept.segments.size());
                for (u32 k = 0; k < r.count; ++k) kept.segments.push_back(std::move(tile.segments[r.first + k]));
                kept.roads.push_back(moved);
            }
            tile = std::move(kept);
        }
        say("dropped", dropped, "scraps");
    }

    // Neighbors sit together in the file: rows from north to south.
    std::vector<std::pair<std::pair<int, int>, Tile*>> list;
    for (auto& [key, tile] : tiles)
        if (!tile.roads.empty() && (key.first + 1) * kTile > box[0] && key.first * kTile < box[2]
            && (key.second + 1) * kTile > box[1] && key.second * kTile < box[3]) list.push_back({key, &tile});
    parallel(list.size(), [&](size_t i) {
        Tile& t = *list[i].second;
        const auto place = [&](const Road& r) {
            const u32 v = t.segments[r.first].path.front();
            return std::pair<int, int>(-int(std::floor(lat[v] / 1e7 / 0.01)), lon[v]);
        };
        std::vector<u32> order(t.roads.size());
        for (u32 k = 0; k < order.size(); ++k) order[k] = k;
        std::stable_sort(order.begin(), order.end(), [&](u32 a, u32 b) { return place(t.roads[a]) < place(t.roads[b]); });
        Tile sorted;
        for (u32 k : order) {
            Road r = t.roads[k];
            const u32 first = r.first;
            r.first = u32(sorted.segments.size());
            for (u32 j = 0; j < r.count; ++j) sorted.segments.push_back(std::move(t.segments[first + j]));
            sorted.roads.push_back(r);
        }
        t = std::move(sorted);
    });

    // Attach places to the nearest usable road.
    std::vector<Place> places;
    {
        std::ifstream in(places_file);
        for (std::string line; std::getline(in, line);) {
            Place p;
            size_t a = 0;
            std::string part[4];
            for (auto& x : part) { const size_t b = line.find('\t', a); x = line.substr(a, b - a); a = b + 1; }
            p.kind = part[0]; p.lon = std::stod(part[1]); p.lat = std::stod(part[2]); p.reach = std::stod(part[3]);
            p.rest = line.substr(a);
            places.push_back(std::move(p));
        }
    }
    std::map<std::pair<int, int>, u32> slot;
    for (u32 i = 0; i < list.size(); ++i) slot[list[i].first] = i;
    std::vector<std::vector<u32>> near(list.size());
    std::vector<double> best(places.size(), 1e18), along(places.size());
    std::vector<u32> on_tile(places.size(), kNone), on_segment(places.size());
    {
        constexpr double kCell = 0.02;
        std::unordered_map<i64, std::vector<u32>> cells;
        const auto cell = [&](double x, double y) { return i64(std::floor(x / kCell)) * 1000000 + i64(std::floor(y / kCell)); };
        for (u32 i = 0; i < places.size(); ++i) {
            const auto& p = places[i];
            const double dy = p.reach / 111000, dx = dy / std::cos(p.lat * M_PI / 180);
            for (double x = std::floor((p.lon - dx) / kCell); x <= std::floor((p.lon + dx) / kCell); ++x)
                for (double y = std::floor((p.lat - dy) / kCell); y <= std::floor((p.lat + dy) / kCell); ++y)
                    cells[i64(x) * 1000000 + i64(y)].push_back(i);
        }
        std::vector<std::mutex> locks(4096);
        parallel(list.size(), [&](size_t ti) {
            const Tile& t = *list[ti].second;
            for (u32 s = 0; s < t.segments.size(); ++s) {
                const Segment& seg = t.segments[s];
                if (!usable(seg)) continue;
                for (size_t k = 0; k + 1 < seg.path.size(); ++k) {
                    const auto a = coord(seg.path[k]), b = coord(seg.path[k + 1]);
                    const i64 x0 = i64(std::floor(std::min(a.lon, b.lon) / kCell)), x1 = i64(std::floor(std::max(a.lon, b.lon) / kCell));
                    const i64 y0 = i64(std::floor(std::min(a.lat, b.lat) / kCell)), y1 = i64(std::floor(std::max(a.lat, b.lat) / kCell));
                    for (i64 x = x0; x <= x1; ++x) for (i64 y = y0; y <= y1; ++y) {
                        const auto c = cells.find(x * 1000000 + y);
                        if (c == cells.end()) continue;
                        for (u32 i : c->second) {
                            const auto hit = gravel::project_to_segment({places[i].lat, places[i].lon}, a, b);
                            if (hit.distance_m > places[i].reach || hit.distance_m > best[i]) continue;
                            std::lock_guard hold(locks[i % locks.size()]);
                            // On a tie, the lower tile and segment, so every run gives the same file.
                            if (hit.distance_m > best[i] || (hit.distance_m == best[i] && std::pair(on_tile[i], on_segment[i]) <= std::pair(u32(ti), s))) continue;
                            best[i] = hit.distance_m; on_tile[i] = u32(ti); on_segment[i] = s; along[i] = double(k) + hit.t;
                        }
                    }
                }
            }
        });
    }
    size_t lost = 0;
    for (u32 i = 0; i < places.size(); ++i) {
        const std::pair<int, int> key(int(std::floor(places[i].lon / kTile)), int(std::floor(places[i].lat / kTile)));
        const auto it = slot.find(key);
        if (on_tile[i] == kNone) ++lost;
        if (it != slot.end()) near[it->second].push_back(i);
    }
    say(places.size(), "places,", lost, "not near a road");

    // Write the tiles.
    std::vector<u32> border(ends, kNone);
    u32 borders = 0;
    for (auto& [key, tile] : list)
        for (auto& s : tile->segments) for (u32 v : {number[s.path.front()], number[s.path.back()]})
            if (shared[v] && border[v] == kNone) border[v] = borders++;
    const auto e5 = [](int32_t v) { return i64(std::llround(v / 100.0)); };
    std::atomic<u64> total{0};
    parallel(list.size(), [&](size_t ti) {
        const auto [tx, ty] = list[ti].first;
        const Tile& t = *list[ti].second;
        std::unordered_map<u32, u32> local;
        std::vector<u32> nodes;
        Bytes a, b, time, flags, per_road, name, inner, dlat, dlon, la, lo, edge;
        std::unordered_map<u32, u32> words;
        std::string names;
        size_t points = 0;
        for (const Road& r : t.roads) {
            per_road.whole(r.count);
            const auto [it, fresh] = words.try_emplace(r.name, u32(words.size()));
            if (fresh) { if (words.size() > 1) names += '\n'; names += w.names[r.name]; }
            name.whole(it->second);
            for (u32 k = 0; k < r.count; ++k) {
                const Segment& s = t.segments[r.first + k];
                for (auto [v, into] : {std::pair(s.path.front(), &a), std::pair(s.path.back(), &b)}) {
                    const auto [at, first] = local.try_emplace(v, u32(nodes.size()));
                    if (first) nodes.push_back(v);
                    into->whole(first ? 0 : nodes.size() - at->second);
                }
                time.whole(u64(std::llround(s.seconds * 100)));
                flags.data += char(r.kind | (usable(s) ? 4 : 0) | (s.oneway ? 128 : 0));
                // Straighten the shape by up to about 8 meters.
                std::vector<uint8_t> keep(s.path.size());
                keep.front() = keep.back() = 1;
                const double squash = std::cos(lat[s.path[0]] / 1e7 * M_PI / 180);
                std::vector<std::pair<size_t, size_t>> todo{{0, s.path.size() - 1}};
                while (!todo.empty()) {
                    const auto [p, q] = todo.back();
                    todo.pop_back();
                    const double px = lon[s.path[p]] * squash, py = lat[s.path[p]], dx = lon[s.path[q]] * squash - px, dy = lat[s.path[q]] - py;
                    double worst = 750;
                    size_t which = 0;
                    for (size_t m = p + 1; m < q; ++m) {
                        const double x = lon[s.path[m]] * squash - px, y = lat[s.path[m]] - py, len = dx * dx + dy * dy;
                        const double u = len ? std::clamp((x * dx + y * dy) / len, 0.0, 1.0) : 0, far = std::hypot(x - u * dx, y - u * dy);
                        if (far > worst) { worst = far; which = m; }
                    }
                    if (which) { keep[which] = 1; todo.push_back({p, which}); todo.push_back({which, q}); }
                }
                i64 y = e5(lat[s.path[0]]), x = e5(lon[s.path[0]]);
                u32 bends = 0;
                for (size_t m = 1; m + 1 < s.path.size(); ++m) if (keep[m]) {
                    const i64 ny = e5(lat[s.path[m]]), nx = e5(lon[s.path[m]]);
                    dlat.sign(ny - y); dlon.sign(nx - x);
                    y = ny; x = nx; ++bends;
                }
                inner.whole(bends);
                points += bends;
            }
        }
        i64 y = 0, x = 0;
        for (u32 v : nodes) { la.sign(e5(lat[v]) - y); lo.sign(e5(lon[v]) - x); y = e5(lat[v]); x = e5(lon[v]); }
        u32 borders_here = 0;
        i64 last_node = 0, last_border = 0;
        for (u32 k = 0; k < nodes.size(); ++k) if (const u32 g = border[number[nodes[k]]]; g != kNone) {
            edge.whole(k - last_node); edge.sign(i64(g) - last_border);
            last_node = k; last_border = g; ++borders_here;
        }
        // Places, one line each: kind, where on the road network, longitude, latitude, the rest.
        std::string text;
        for (u32 i : near[ti]) {
            char line[200];
            const auto& p = places[i];
            if (on_tile[i] == kNone) std::snprintf(line, sizeof line, "%s\t\t\t\t\t%.5f\t%.5f\t", p.kind.c_str(), p.lon, p.lat);
            else {
                const Segment& s = list[on_tile[i]].second->segments[on_segment[i]];
                // The share of the segment's driving time. At a junction it is exactly 0 or 1.
                double before = 0, all = 0;
                for (size_t k = 0; k + 1 < s.path.size(); ++k) {
                    const double m = gravel::haversine_meters(coord(s.path[k]), coord(s.path[k + 1])) / (s.speeds.empty() ? 1 : s.speeds[k]);
                    if (double(k) + 1 <= along[i]) before += m; else if (double(k) < along[i]) before += m * (along[i] - double(k));
                    all += m;
                }
                char share[12] = "0";
                if (along[i] >= double(s.path.size() - 1)) std::strcpy(share, "1");
                else if (along[i] > 0) std::snprintf(share, sizeof share, "%.5f", before / all);
                std::snprintf(line, sizeof line, "%s\t%d\t%d\t%u\t%s\t%.5f\t%.5f\t", p.kind.c_str(), list[on_tile[i]].first.first - tx,
                              list[on_tile[i]].first.second - ty, on_segment[i], share, p.lon, p.lat);
            }
            text += line; text += p.rest; text += '\n';
        }
        std::string head = "{\"nodes\":" + std::to_string(nodes.size()) + ",\"segments\":" + std::to_string(t.segments.size())
            + ",\"roads\":" + std::to_string(t.roads.size()) + ",\"points\":" + std::to_string(points)
            + ",\"borders\":" + std::to_string(borders_here) + ",\"streams\":[";
        std::string body;
        bool first = true;
        for (const auto& [key, data] : std::initializer_list<std::pair<const char*, const std::string*>>{
                 {"lat", &la.data}, {"lon", &lo.data}, {"a", &a.data}, {"b", &b.data}, {"time", &time.data}, {"flags", &flags.data},
                 {"per_road", &per_road.data}, {"name", &name.data}, {"inner", &inner.data}, {"dlat", &dlat.data}, {"dlon", &dlon.data},
                 {"border", &edge.data}, {"names", &names}, {"places", &text}}) {
            head += (first ? "[\"" : ",[\"") + std::string(key) + "\"," + std::to_string(data->size()) + "]";
            body += *data;
            first = false;
        }
        head += "]}";
        const u32 size_of = u32(head.size());
        std::ofstream file(out + "/" + std::to_string(tx) + "_" + std::to_string(ty) + ".bin", std::ios::binary);
        file.write(reinterpret_cast<const char*>(&size_of), 4);
        file << head << body;
        total += 4 + head.size() + body.size();
    });
    say(list.size(), "tiles written,", total / 1e6, "MB before compression;", borders, "shared junctions");
}
