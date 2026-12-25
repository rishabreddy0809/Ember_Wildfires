# Audit of Parts 1 to 5 (wildfire experiment)

Audited on 2026-11-29. Notebook: `experiment/notebooks/wildfire_experiment.ipynb`, run as a copy
(`experiment/notebooks/audit_copy.ipynb`) in `experiment/.venv` (Python 3.9.6, pandas 2.3.3,
geopandas 1.0.1, scikit-learn 1.6.1, scipy 1.13.1). In the copy, every `to_csv` was redirected
to a temporary folder, so no results file was written. Checksums show that all 17 original files in
`data/`, `results/` and `notebooks/` are unchanged.

**Summary: no coding bugs found.** Every number in `part4_control.csv` and `part5_dbscan.csv`
was reproduced exactly from a fresh kernel and by recomputing with `sklearn.metrics`. Two
weaknesses in how the **labels** are defined did fail the audit. The code does what Part 3 step 9 asked
for, but the labels are wrong for some detections. The first one changes the results a lot.

---

## Problems that change the results (read first)

### FAIL 1: Fire pixels at the edge of a perimeter are labelled "false alarm" (large effect)
- A detection is labelled 1 only if its **centre point** is inside a perimeter. FIRMS pixels are
  375 m wide (VIIRS) or about 1 km wide (MODIS), and edge pixels of a real fire often have their centre just outside
  the mapped line.
- **2021 test set: 12,333 of 22,776 false alarms (54.1%) are within 375 m of a 2021 perimeter, and
  14,014 (61.5%) are within 1 km.** The 2020 training set is the same: 13,038 of 25,196 (51.7%) are within 375 m.
- If you allow a one-pixel margin (375 m for VIIRS, 1,000 m for MODIS), 13,412 of the 22,776 test labels
  change from 0 to 1, and 14,139 of the 25,196 training labels do too. The scores would become:

  | 2021 | Control precision now → with margin | DBSCAN precision now → with margin | DBSCAN recall now → with margin |
  |---|---|---|---|
  | June | 53.18 → 66.42 | 60.60 → 74.98 | 99.54 → 98.62 |
  | July | 89.43 → 95.51 | 90.91 → 96.97 | 99.58 → 99.45 |
  | August | 94.54 → 99.00 | 94.89 → 99.31 | 99.51 → 99.45 |
  | September | 90.43 → 97.69 | 91.18 → 98.39 | 99.27 → 99.15 |
  | October | 67.48 → 78.11 | 71.63 → 82.63 | 98.58 → 98.24 |
  | November | 0.35 → 2.00 | 0.24 → 1.77 | 50.00 → 63.04 |
  | Overall | 90.29 → 96.01 | 91.48 → 97.17 | 99.43 → 99.32 |
  | Monthly average | 65.90 → 73.12 | 68.24 → 75.68 | 91.08 → 92.99 |

  With the margin, false alarms fall from 22,776 to 9,364, and November's real fires rise from 8 to 46.
- **Smallest fix:** in Part 3 step 9, before the spatial join, buffer the perimeters by 375 m for
  VIIRS detections and 1,000 m for MODIS detections. That's one `perimeters.buffer(...)` per sensor and about 5 lines.
  The margin size is an experimental choice, so write it in your logbook either way. Then re-run Parts 3 to 5.

### FAIL 2: Labels ignore the fire dates (small effect)
- Part 3 step 9 checks only the **year** of the fire. It never uses `ALARM_DATE` or `CONT_DATE`, so a
  detection inside a 2021 perimeter counts as real fire even weeks before that fire started or
  after it was contained. The "24 hours" in Part 3 is used only for `nearby_modis` and `nearby_viirs`, not for labels.
- Detections labelled 1 whose date falls outside their fire's alarm-to-containment dates:
  - With no slack: 196 in 2021 and 682 in 2020.
  - With ±1 day of slack: 173 in 2021 and 548 in 2020. In 2021 these are 6 in June, 28 in July, 66 in August, 68 in September, 3 in October and 2 in November.
- If these 173 test labels change to 0, overall control precision goes from 90.29 to 90.21 and
  DBSCAN precision from 91.48 to 91.42. The largest monthly change is DBSCAN recall in November,
  50.00 → 66.67, which moves 2 of its 8 real fires.
- **Smallest fix:** after the spatial join in step 9, keep a match only if `acq_date` is between
  `ALARM_DATE − 1 day` and `CONT_DATE + 1 day`, and keep the 11 perimeters with no containment date.
  That's about 4 lines.

---

## 1. Reproducibility
| Check | Result | Numbers |
|---|---|---|
| Fresh kernel, all cells top to bottom | PASS | 22 of 22 code cells ran in order (execution counts 1–22) with no errors |
| Same numbers as `part4_control.csv` | PASS | Fresh output is byte-identical |
| Same numbers as `part5_dbscan.csv` | PASS | Fresh output is byte-identical |
| Out-of-order or deleted-cell dependencies | PASS (note) | None, since a fresh run works. Note: Part 5 step 4 reads `results/part4_control.csv` from disk instead of the Part 4 variables, so Part 4 must have saved that file first. The first cell imports `RandomForestClassifier`, which is unused so far and harmless. |

## 2. Data (Part 3)
| Check | Result | Numbers |
|---|---|---|
| 2021 rows: 42,789 + 191,697 = test_2021 | PASS | 234,486 |
| 2020 rows: 47,066 + 226,135 = train_2020 | PASS | 273,201 |
| Spatial join or merge duplicated or dropped rows | PASS | Combined table has 507,687 rows = sum of the 4 files, with a unique index. The join is reduced to unique detections before labelling. |
| Exact duplicates (lat, lon, date, time, sensor) | PASS | 0, and 0 identical rows across all columns |
| Every date between Jun 1 and Nov 30 of its year | PASS | All 507,687 |
| Only `fire_archive` files, no NRT | PASS | Each zip holds exactly one `fire_archive_*.csv`, and the four `*_CA.csv` files are byte-identical to them. Versions: MODIS C6.03, VIIRS 2.0 (archive). Satellites: Terra, Aqua, SNPP. |
| Confidence on one scale | PASS | MODIS values are whole numbers from 0 to 100. The edges map correctly (0 and 29 → 1, 30 and 79 → 2, 80 and 100 → 3), with 0 mismatches. VIIRS l/n/h → 1/2/3, with 0 mismatches. |
| Any detections filtered by confidence | PASS (none) | 0 rows removed. Low-confidence detections are kept: 11,112 in 2021 and 12,935 in 2020. |
| Note: FIRMS `type` flags not filtered | Note | In 2021, 3,407 detections are flagged type 2 ("static land source", such as industrial heat), and 3,360 of them are labelled false alarm (14.8% of all false alarms). 239 are type 3 (offshore). Not a bug; just know they're in the data. |
| Note: detections outside California | Note | About 421 detections fall outside a rough outline of California (353 in 2021, 344 of them in July). 356 of them are labelled real fire because they're inside FRAP perimeters, so they don't inflate false alarms. |

## 3. Labels (Part 3)
| Check | Result | Numbers |
|---|---|---|
| 2 km measured in metres, not degrees | PASS | Points and perimeters are both in EPSG:32611 (UTM 11N, metres) before the KD-tree search. Compared with true ground distance, UTM 11N is off by a median of 0.13% and at most 0.32%, so 2 km is between 1.994 and 2.006 km. |
| 24 h window and FRAP alarm/containment dates | **FAIL** (see FAIL 2) | Labels don't use the dates at all |
| FRAP perimeters with missing or bad dates | PASS (note) | 892 perimeters. 0 missing alarm dates. 11 missing containment dates (13 to 8,872 acres). 0 with containment before alarm. 0 whose alarm year differs from `YEAR_`. 197 started outside June to November, for example spring fires. 4 lasted more than 180 days. All are currently kept and treated the same, because dates are ignored. |
| Time zones (FIRMS UTC vs FRAP local dates) | PASS for current labels (note) | Labels don't use dates, so time zones can't shift them now. If FAIL 2's fix is applied, at most 19 labels depend on the time zone. FRAP dates are stored as midnight UTC of the local date. **Month trials:** months come from the UTC `acq_date`. 381 test detections fall in a different month in Pacific time: 263 are September in UTC but August locally, plus 23 in July, 37 in August and 58 in October. This affects the control and DBSCAN equally. |
| Hand re-label of 500 random detections (seed 42) | PASS | 500 of 500 agree. This used a separate method: shapely `contains` in latitude/longitude, one perimeter at a time, not the geopandas join in metres. The sample had 456 real fires and 44 false alarms. |
| Perimeter-edge labels | **FAIL** (see FAIL 1) | 54% of 2021 false alarms are within 375 m of a perimeter |

## 4. Leakage
| Check | Result | Numbers |
|---|---|---|
| 2020 training set has no 2021 rows | PASS | train_2020 has only 2020 rows, test_2021 only 2021, and no rows are in both |
| 2020 labels use only 2020 perimeters | PASS | 0 training labels came from a 2021 perimeter |
| Nearby counts can't mix years | PASS | 182.5 days between the last 2020 detection and the first 2021 detection, much longer than the 24 h window |
| DBSCAN used only 2021 data | PASS | 234,486 rows, all 2021, with the same index as test_2021 |
| Note for Part 6 | Note | `nearby_modis` and `nearby_viirs` count detections up to 24 h **after** each detection as well as before. That's fine for judging past data, but a real-time system wouldn't have the later data. Say this in your report if you use them as Random Forest features. |

## 5. Control (Part 4)
| Check | Result | Numbers |
|---|---|---|
| sklearn precision/recall by month and overall vs `part4_control.csv` | PASS | Largest difference 0.00 percentage points. TP, FP and FN match in all 7 rows. |
| TP + FN = real fires, FP + TN = false alarms | PASS | All 6 months and overall (TN = 0, FN = 0, as expected for "always fire") |

## 6. DBSCAN (Part 5)
| Check | Result | Numbers |
|---|---|---|
| HHMM → time | PASS | 0 → 00:00, 5 → 00:05, 59 → 00:59, 100 → 01:00, 917 → 09:17, 1200 → 12:00, 2359 → 23:59. Real `acq_time` range is 504 to 2222, with 0 values where the minutes are 60 or more, and 0 timestamps that failed to build. |
| Timestamp matches Part 3 | PASS | Identical for all 234,486 rows |
| Projection EPSG:3310 | PASS | Re-projected x_m and y_m match to 0.0 m |
| t_scaled = hours × 1000 / 24 from earliest detection | PASS | Earliest detection is 2021-06-01 09:17 UTC with t_scaled = 0. Recomputed values match with 0.0 difference. |
| eps=1000, min_samples=2, kd_tree, Euclidean | PASS | Read back from the fitted model: eps 1000, min_samples 2, algorithm kd_tree, metric euclidean |
| Features are only (x_m, y_m, t_scaled), no leakage | PASS | Feature array is 234,486 × 3 and equal to those three columns. `label` and `sensor` aren't in it. |
| sklearn precision/recall by month and overall vs `part5_dbscan.csv` | PASS | Largest difference 0.00 percentage points. TP, FP and FN match in all 7 rows, and the monthly averages match (68.24 and 91.08). |
| TP + FN = real fires, FP + TN = false alarms, every month | PASS | All 6 months and overall. Kept + dropped = rows in every month. |
| Row-order shuffles (3) | PASS | Seeds 1, 2 and 3 gave 0 changed predictions, 2,678 clusters and 4,393 noise points each time, with the same grouping into clusters. With min_samples=2, every clustered point is a core point (230,093), so there are no order-dependent border points. |
| Note: what the settings mean | Note | sklearn counts the point itself in min_samples, so a detection is "noise" exactly when **no other detection** lies within 1,000 in (x, y, t) space. Verified: identical for all rows. eps is one combined distance, so 0.7 km and 0.7 days apart (√(0.7² + 0.7²) ≈ 0.99) counts as a neighbour, while 0 km and 1.1 days apart doesn't. |
| Note: small November trial | Note | November has only 8 real fires, so its DBSCAN recall (50%) rests on 4 detections. |

---

## Files
- `experiment/notebooks/audit_copy.ipynb`: the executed copy. It isn't covered by `.gitignore`, so don't commit it unless you want it in git.
- Nothing was installed, committed or fixed.
