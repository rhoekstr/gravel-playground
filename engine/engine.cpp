// Runs Gravel's own search (gravel-core) in the browser.
//
// A segment is a stretch of road between two nodes. The page says which segments are closed and
// where to start; Gravel's Dijkstra does the rest. Travel can run away from the starts (a fire
// engine) or toward them (a trip to hospital).
#include "gravel/core/array_graph.h"
#include "gravel/core/dijkstra.h"

#include <cstdint>
#include <limits>
#include <vector>

namespace {
using gravel::ArrayGraph;
using gravel::Weight;

constexpr Weight kNever = std::numeric_limits<Weight>::infinity();

struct Layout {
    std::vector<uint32_t> offsets, targets, segment;
};

uint32_t nodes = 0, segments = 0;
std::vector<uint32_t> from, to;
std::vector<float> seconds;
std::vector<uint8_t> oneway, closed;
Layout layouts[2];  // 0: toward the starts, 1: away from them
std::vector<float> distance;
std::vector<int32_t> previous;

void lay_out(bool away) {
    auto& l = layouts[away];
    l.offsets.assign(nodes + 1, 0);
    // Away: follow traffic. Toward: follow it backward.
    auto each = [&](auto&& use) {
        for (uint32_t s = 0; s < segments; ++s) {
            const uint32_t a = away ? from[s] : to[s], b = away ? to[s] : from[s];
            use(a, b, s);
            if (!oneway[s] && a != b) use(b, a, s);
        }
    };
    each([&](uint32_t a, uint32_t, uint32_t) { ++l.offsets[a + 1]; });
    for (uint32_t i = 0; i < nodes; ++i) l.offsets[i + 1] += l.offsets[i];
    l.targets.resize(l.offsets[nodes]);
    l.segment.resize(l.offsets[nodes]);
    auto next = l.offsets;
    each([&](uint32_t a, uint32_t b, uint32_t s) {
        l.targets[next[a]] = b;
        l.segment[next[a]++] = s;
    });
}
}  // namespace

extern "C" {
void setup(uint32_t node_count, uint32_t segment_count) {
    nodes = node_count;
    segments = segment_count;
    from.resize(segments);
    to.resize(segments);
    seconds.resize(segments);
    oneway.assign(segments, 0);
    closed.assign(segments, 0);
    distance.resize(nodes);
    previous.resize(nodes);
}
uint32_t* from_ptr() { return from.data(); }
uint32_t* to_ptr() { return to.data(); }
float* seconds_ptr() { return seconds.data(); }
uint8_t* oneway_ptr() { return oneway.data(); }
uint8_t* closed_ptr() { return closed.data(); }
float* distance_ptr() { return distance.data(); }
int32_t* previous_ptr() { return previous.data(); }

void ready() {
    lay_out(false);
    lay_out(true);
}

// Travel time in seconds between every node and the nearest of `count` starts. Each start is a
// node and the time already spent getting to it. `previous` holds the next node toward that start,
// -1 at a start itself and -2 where nothing can be reached.
void search(const uint32_t* start, const float* head_start, uint32_t count, int away) {
    const auto& l = layouts[away != 0];
    std::vector<uint32_t> offsets = l.offsets, targets = l.targets;
    std::vector<Weight> weights(l.segment.size());
    for (size_t i = 0; i < weights.size(); ++i) {
        const uint32_t s = l.segment[i];
        weights[i] = closed[s] ? kNever : seconds[s];
    }
    // One extra node joined to every start.
    targets.insert(targets.end(), start, start + count);
    weights.insert(weights.end(), head_start, head_start + count);
    offsets.push_back(static_cast<uint32_t>(targets.size()));
    const ArrayGraph graph(std::move(offsets), std::move(targets), std::move(weights));
    const auto found = gravel::dijkstra(graph, nodes);
    for (uint32_t i = 0; i < nodes; ++i) {
        const bool there = found.distances[i] < kNever;
        distance[i] = there ? static_cast<float>(found.distances[i]) : std::numeric_limits<float>::infinity();
        previous[i] = !there ? -2 : found.predecessors[i] == nodes ? -1 : static_cast<int32_t>(found.predecessors[i]);
    }
}
}
