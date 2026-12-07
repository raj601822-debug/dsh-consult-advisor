from collections import defaultdict

def group_by(items):
    groups = defaultdict(list)
    for k, v in items:
        groups[k].append(v)
    for k, v in groups.items():
        print(k, v)
    return groups
