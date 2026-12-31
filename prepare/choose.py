"""Pick the simulated flood whose results sit closest to the average of all of them."""
import pickle
import sys

import pandas as pd

parts = []
for which in ("open", "all"):
    each = pickle.load(open(f"{sys.argv[1]}/answers_{which}.pkl", "rb"))[1]
    each["share"] = each["cut_off"] / each["people"]
    parts.append(each.pivot(index="run", columns="service", values="share").add_prefix(which + " "))
table = pd.concat(parts, axis=1)
gap = (table - table.mean()).abs()
gap[[c for c in gap if "emergency" in c]] *= 5  # the figures people will compare most
gap["score"] = gap.max(axis=1)
best = gap["score"].idxmin()
print("runs", table.index.min(), "to", table.index.max(), "best", best)
print(pd.DataFrame(dict(average=table.mean(), chosen=table.loc[best])).round(4))
