"""Check the confirmed muscle action table and write models/muscle_actions.json.

    python tools/build_muscle_actions.py

The table lives in tools/muscle_action_specs.py. This checks that it names every muscle the
viewer has (tools/static_muscle_specs.py) and no other, that every movement names real
muscles and parts, and that every muscle that moves a joint is used by at least one movement.
It stops with a list of problems instead of writing a file that disagrees with the viewer.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import static_muscle_specs  # noqa: E402
import muscle_action_specs as spec  # noqa: E402

OUT = os.path.join(HERE, '..', 'models', 'muscle_actions.json')


def main():
    viewer = {m['id']: m for r in static_muscle_specs.REGIONS.values() for m in r['muscles']}
    problems = []

    missing = sorted(set(viewer) - set(spec.MUSCLES))
    extra = sorted(set(spec.MUSCLES) - set(viewer))
    if missing:
        problems.append(f'muscles in the viewer with no actions: {missing}')
    if extra:
        problems.append(f'actions for muscles the viewer does not have: {extra}')

    used = set()
    for mv in spec.MOVEMENTS:
        name = f"{mv['joint']} {mv['movement']}"
        if mv['joint'] not in spec.BUILD_ORDER:
            problems.append(f'{name}: joint not in BUILD_ORDER')
        for ref in mv['prime'] + mv['assist']:
            mid, _, part = ref.partition('.')
            m = spec.MUSCLES.get(mid)
            if m is None:
                problems.append(f'{name}: unknown muscle {ref}')
                continue
            if part and part not in m.get('parts', {}):
                problems.append(f'{name}: {mid} has no part {part}')
            if m.get('still'):
                problems.append(f'{name}: {mid} is marked still')
            used.add(mid)
        if not mv['prime']:
            problems.append(f'{name}: no prime mover')

    for mid, m in spec.MUSCLES.items():
        if not m.get('still') and mid not in used:
            problems.append(f'{mid} moves a joint but no movement uses it')

    if problems:
        print('\n'.join(problems))
        sys.exit(1)

    muscles = {}
    for mid, m in spec.MUSCLES.items():
        muscles[mid] = dict(label=viewer[mid]['label'], **m)
    order = {j: i for i, j in enumerate(spec.BUILD_ORDER)}
    data = dict(
        confirmed='2026-12-12',
        source='Master muscle action table (Claude Doc), confirmed by the user',
        build_order=spec.BUILD_ORDER,
        muscles=muscles,
        movements=sorted(spec.MOVEMENTS, key=lambda mv: order[mv['joint']]),
    )
    with open(OUT, 'w') as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write('\n')
    still = sum(1 for m in spec.MUSCLES.values() if m.get('still'))
    print(f'{len(muscles)} muscles ({still} still), {len(spec.MOVEMENTS)} movements -> {os.path.relpath(OUT)}')


if __name__ == '__main__':
    main()
