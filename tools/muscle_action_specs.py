"""The confirmed actions of every muscle in the viewer, and the movements they drive.

This is the master muscle action table the user confirmed on 2026-12-12
(Claude Doc "Master muscle action table": https://claude.ai/artifact/2CdPqe2Z7yrR2SFFifxTRU).
Change it there first, then here. `tools/build_muscle_actions.py` checks it against
`tools/static_muscle_specs.py` and writes `models/muscle_actions.json`, which the animations read.

MUSCLES, by the viewer's muscle id:
  primary, secondary  actions, as plain words (a muscle with parts has them on each part instead)
  parts               muscles whose parts do different jobs: part id -> its own label, primary, secondary.
                      The viewer draws the muscle as one shape; the animation reshapes each part of it.
  still               True for a muscle that moves no joint and is left still for now
  later               a motion it may get later that no joint drives (breathing cycle, squeeze, swallow)
  note                anything the animation must know

MOVEMENTS, in the order the joints will be built: joint, movement, range, prime movers, assisting.
  range               (from, to, unit, approx): approx is True where no AAOS figure was found
                      (AAOS figures via https://www.physio-pedia.com/Range_of_Motion_Normative_Values)
  prime, assist       muscle ids, or `id.part` for one part of a muscle with parts
  joints              for a movement shared by several joints: each joint's angle at the top of the range
"""


def M(primary=(), secondary=(), note='', parts=None, still=False, later=None):
    d = dict(primary=list(primary), secondary=list(secondary))
    if note:
        d['note'] = note
    if parts:
        d['parts'] = {}
        for pid, label, prim, sec, *note_ in parts:
            part = dict(label=label, primary=list(prim), secondary=list(sec))
            if note_:
                part['note'] = note_[0]
            d['parts'][pid] = part
        del d['primary'], d['secondary']
    if still:
        d['still'] = True
    if later:
        d['later'] = later
    return d


MUSCLES = {
    # ---- shoulder girdle and shoulder ----
    'trapezius': M(parts=[
        ('upper', 'Upper (descending) fibres', ['scapular elevation', 'scapular upward rotation'],
         ['neck extension', 'neck lateral flexion (same side)', 'head rotation (opposite side)']),
        ('middle', 'Middle (transverse) fibres', ['scapular retraction'], []),
        ('lower', 'Lower (ascending) fibres', ['scapular depression', 'scapular upward rotation'], ['scapular retraction']),
    ]),
    'levator_scapulae': M(['scapular elevation'], ['scapular downward rotation', 'neck lateral flexion (same side)', 'neck rotation (same side)']),
    'rhomboid_minor': M(['scapular retraction', 'scapular downward rotation'], ['scapular elevation'], 'Moves with rhomboid major.'),
    'rhomboid_major': M(['scapular retraction', 'scapular downward rotation'], ['scapular elevation']),
    'serratus_anterior': M(['scapular protraction', 'scapular upward rotation (lower fibres)'], ['holds scapula against the ribs'],
                           "Not split: weight the upward rotation toward the lower fibres along the one shape."),
    'pectoralis_minor': M(['scapular depression', 'scapular protraction'], ['scapular downward rotation', 'lifts ribs in forced breathing']),
    'subclavius': M(['depresses and steadies the clavicle'], [], 'Barely visible movement.'),
    'pectoralis_major': M(parts=[
        ('clavicular', 'Clavicular part', ['shoulder flexion', 'shoulder adduction', 'shoulder medial rotation'], ['shoulder horizontal adduction']),
        ('sternocostal', 'Sternocostal part', ['shoulder adduction', 'shoulder medial rotation', 'shoulder extension from flexion'], ['shoulder horizontal adduction']),
    ]),
    'latissimus_dorsi': M(['shoulder extension', 'shoulder adduction', 'shoulder medial rotation'],
                          ['scapular depression', 'trunk extension and lateral flexion when the arm is fixed']),
    'deltoid': M(parts=[
        ('anterior', 'Anterior (clavicular) fibres', ['shoulder flexion', 'shoulder medial rotation'], ['shoulder horizontal adduction']),
        ('middle', 'Middle (acromial) fibres', ['shoulder abduction (after the first ~15 degrees)'], []),
        ('posterior', 'Posterior (spinal) fibres', ['shoulder extension', 'shoulder lateral rotation'], ['shoulder horizontal abduction']),
    ]),
    'supraspinatus': M(['shoulder abduction (first ~15 degrees)'], ['holds the humeral head in the socket'], 'Rotator cuff.'),
    'infraspinatus': M(['shoulder lateral rotation'], ['holds the humeral head in the socket', 'shoulder horizontal abduction'], 'Rotator cuff.'),
    'teres_minor': M(['shoulder lateral rotation'], ['holds the humeral head in the socket', 'shoulder adduction'], 'Rotator cuff.'),
    'subscapularis': M(['shoulder medial rotation'], ['holds the humeral head in the socket', 'shoulder adduction'], 'Rotator cuff.'),
    'teres_major': M(['shoulder extension', 'shoulder adduction', 'shoulder medial rotation'], [], 'Moves with latissimus dorsi.'),
    'coracobrachialis': M(['shoulder flexion', 'shoulder adduction']),

    # ---- arm, elbow, forearm and wrist ----
    'biceps_brachii': M(parts=[
        ('long_head', 'Long head', ['forearm supination', 'elbow flexion'], ['shoulder flexion', 'shoulder abduction'],
         'Strongest supinator when the elbow is bent.'),
        ('short_head', 'Short head', ['forearm supination', 'elbow flexion'], ['shoulder flexion', 'shoulder adduction']),
    ]),
    'brachialis': M(['elbow flexion'], [], 'Deepest elbow flexor; works in any forearm position.'),
    'brachioradialis': M(['elbow flexion (strongest with the forearm mid-way)'],
                         ['brings the forearm to mid-position from pronation or supination']),
    'triceps_brachii': M(parts=[
        ('long_head', 'Long head', ['elbow extension'], ['shoulder extension', 'shoulder adduction']),
        ('lateral_head', 'Lateral head', ['elbow extension'], []),
        ('medial_head', 'Medial head', ['elbow extension'], [], 'Deepest head.'),
    ]),
    'anconeus': M([], ['elbow extension', 'steadies the ulna in pronation']),
    'pronator_teres': M(['forearm pronation'], ['elbow flexion']),
    'pronator_quadratus': M(['forearm pronation'], [], 'Deepest pronator; starts every pronation.'),
    'supinator': M(['forearm supination'], [], 'Supinates alone when the elbow is straight.'),
    'flexor_carpi_radialis': M(['wrist flexion', 'wrist radial deviation'], ['elbow flexion']),
    'palmaris_longus': M([], ['wrist flexion', 'tenses the palmar fascia'], 'Absent in about 14% of people.'),
    'flexor_carpi_ulnaris': M(['wrist flexion', 'wrist ulnar deviation'], ['elbow flexion']),
    'flexor_digitorum_superficialis': M(['finger flexion at the PIP joints (index to little)'], ['finger flexion at the MCP joints', 'wrist flexion']),
    'flexor_digitorum_profundus': M(['finger flexion at the DIP joints (index to little)'], ['finger flexion at the PIP and MCP joints', 'wrist flexion'],
                                    'Only muscle that bends the fingertips.'),
    'flexor_pollicis_longus': M(['thumb flexion at the IP joint'], ['thumb flexion at the MCP and CMC joints', 'wrist flexion']),
    'extensor_carpi_radialis_longus': M(['wrist extension', 'wrist radial deviation'], ['elbow flexion']),
    'extensor_carpi_radialis_brevis': M(['wrist extension', 'wrist radial deviation']),
    'extensor_carpi_ulnaris': M(['wrist extension', 'wrist ulnar deviation']),
    'extensor_digitorum': M(['finger extension at the MCP joints (index to little)'], ['finger extension at the IP joints', 'wrist extension'],
                            'IP extension also needs hand muscles the app lacks.'),
    'extensor_digiti_minimi': M(['little finger extension'], ['wrist extension']),
    'extensor_indicis': M(['index finger extension'], ['wrist extension']),
    'abductor_pollicis_longus': M(['thumb abduction and extension at the CMC joint'], ['wrist radial deviation']),
    'extensor_pollicis_brevis': M(['thumb extension at the MCP joint'], ['thumb extension at the CMC joint', 'wrist radial deviation']),
    'extensor_pollicis_longus': M(['thumb extension at the IP joint'], ['thumb extension at the MCP and CMC joints', 'wrist extension']),

    # ---- hip and thigh ----
    'psoas_major': M(['hip flexion'], ['lumbar lateral flexion (same side)', 'trunk flexion when the leg is fixed'],
                     'Moves with iliacus (iliopsoas). No hip rotation (decided).'),
    'iliacus': M(['hip flexion'], ['tilts the pelvis forward when the leg is fixed']),
    'gluteus_maximus': M(['hip extension', 'hip lateral rotation'],
                         ['hip abduction (upper fibres)', 'hip adduction (lower fibres)', 'steadies the extended knee via the iliotibial tract']),
    'gluteus_medius': M(parts=[
        ('anterior', 'Anterior fibres', ['hip abduction', 'hip medial rotation'], ['hip flexion'], 'Keeps the pelvis level in walking.'),
        ('posterior', 'Posterior fibres', ['hip abduction'], ['hip lateral rotation', 'hip extension']),
    ]),
    'gluteus_minimus': M(parts=[
        ('anterior', 'Anterior fibres', ['hip abduction', 'hip medial rotation'], ['hip flexion']),
        ('posterior', 'Posterior fibres', ['hip abduction'], ['hip lateral rotation']),
    ]),
    'tensor_fasciae_latae': M(['hip abduction', 'hip medial rotation', 'hip flexion'], ['steadies the extended knee via the iliotibial tract']),
    'piriformis': M(['hip lateral rotation'], ['hip abduction with the hip flexed'],
                    'Animated as a lateral rotator only; its switch to medial rotation past ~60 degrees of hip flexion is not shown (decided).'),
    'gemellus_superior': M(['hip lateral rotation'], ['hip abduction with the hip flexed'], 'Moves with obturator internus.'),
    'obturator_internus': M(['hip lateral rotation'], ['hip abduction with the hip flexed']),
    'gemellus_inferior': M(['hip lateral rotation'], ['hip abduction with the hip flexed'], 'Moves with obturator internus.'),
    'quadratus_femoris': M(['hip lateral rotation'], ['hip adduction']),
    'obturator_externus': M(['hip lateral rotation'], ['hip adduction']),
    'pectineus': M(['hip adduction', 'hip flexion'], ['hip medial rotation']),
    'adductor_longus': M(['hip adduction'], ['hip flexion', 'hip lateral rotation'], "Lateral rotation, as Gray's 1918 gives it (decided)."),
    'adductor_brevis': M(['hip adduction'], ['hip flexion']),
    'adductor_magnus': M(parts=[
        ('adductor', 'Adductor part', ['hip adduction'], ['hip flexion']),
        ('hamstring', 'Hamstring part', ['hip adduction', 'hip extension'], ['hip medial rotation']),
    ]),
    'gracilis': M(['hip adduction'], ['knee flexion', 'knee medial rotation']),
    'sartorius': M(['hip flexion'], ['hip abduction', 'hip lateral rotation', 'knee flexion', 'knee medial rotation'], 'The cross-legged sitting muscle.'),
    'quadriceps_femoris': M(parts=[
        ('rectus_femoris', 'Rectus femoris', ['knee extension', 'hip flexion'], [], 'Only head that crosses the hip.'),
        ('vastus_lateralis', 'Vastus lateralis', ['knee extension'], []),
        ('vastus_medialis', 'Vastus medialis', ['knee extension'], ['keeps the kneecap on track']),
        ('vastus_intermedius', 'Vastus intermedius', ['knee extension'], [], 'Deepest head.'),
    ]),
    'biceps_femoris': M(parts=[
        ('long_head', 'Long head', ['knee flexion', 'hip extension'], ['knee lateral rotation (when bent)']),
        ('short_head', 'Short head', ['knee flexion'], ['knee lateral rotation (when bent)']),
    ]),
    'semitendinosus': M(['knee flexion', 'hip extension'], ['knee medial rotation (when bent)']),
    'semimembranosus': M(['knee flexion', 'hip extension'], ['knee medial rotation (when bent)']),

    # ---- knee, leg, ankle and foot ----
    'popliteus': M(['unlocks the straight knee (knee medial rotation)'], ['knee flexion']),
    'tibialis_anterior': M(['ankle dorsiflexion', 'foot inversion']),
    'extensor_hallucis_longus': M(['big toe extension'], ['ankle dorsiflexion', 'foot inversion']),
    'extensor_digitorum_longus': M(['extension of toes 2 to 5'], ['ankle dorsiflexion', 'foot eversion']),
    'fibularis_tertius': M([], ['ankle dorsiflexion', 'foot eversion'], 'Missing in some people.'),
    'fibularis_longus': M(['foot eversion'], ['ankle plantarflexion', 'supports the arches']),
    'fibularis_brevis': M(['foot eversion'], ['ankle plantarflexion']),
    'gastrocnemius': M(['ankle plantarflexion'], ['knee flexion'], 'Not split: both heads do the same.'),
    'soleus': M(['ankle plantarflexion'], [], 'Deep to gastrocnemius; does most of the work with the knee bent.'),
    'plantaris': M([], ['ankle plantarflexion', 'knee flexion'], 'Weak; missing in about 10% of people.'),
    'tibialis_posterior': M(['foot inversion'], ['ankle plantarflexion', 'supports the arch'], 'Deepest calf muscle.'),
    'flexor_digitorum_longus': M(['flexion of toes 2 to 5'], ['ankle plantarflexion', 'foot inversion']),
    'flexor_hallucis_longus': M(['big toe flexion'], ['ankle plantarflexion', 'foot inversion'], 'Push-off in walking.'),

    # ---- back, suboccipital and abdominal wall ----
    'splenius_capitis': M(['both sides: head and neck extension', 'one side: lateral flexion (same side)', 'one side: rotation (same side)']),
    'splenius_cervicis': M(['both sides: neck extension', 'one side: lateral flexion (same side)', 'one side: rotation (same side)']),
    'erector_spinae': M(parts=[
        ('iliocostalis', 'Iliocostalis', ['both sides: spine extension', 'one side: lateral flexion (same side)'], ['lowers the ribs'], 'Outermost column.'),
        ('longissimus', 'Longissimus', ['both sides: spine and head extension', 'one side: lateral flexion (same side)'], ['head rotation (same side)']),
        ('spinalis', 'Spinalis', ['both sides: spine extension'], ['one side: lateral flexion'], 'Innermost column.'),
    ]),
    'semispinalis': M(['both sides: thoracic and neck extension'], ['one side: rotation (opposite side)'], 'Capitis part not in the app.'),
    'multifidus': M(['steadies the vertebrae', 'both sides: spine extension'], ['one side: lateral flexion', 'one side: rotation (opposite side)'],
                    'Strongest in the lower back.'),
    'rotatores': M(['steadies the vertebrae'], [], 'Left still: thought to act mainly as position sensors (decided).',
                   still=True, later=None),
    'interspinales': M(['steadies the vertebrae'], ['spine extension']),
    'intertransversarii': M(['steadies the vertebrae'], ['lateral flexion (same side)'], 'Lumbar part only in the app.'),
    'rectus_capitis_posterior_major': M(['head extension'], ['head rotation (same side)']),
    'rectus_capitis_posterior_minor': M(['head extension']),
    'obliquus_capitis_inferior': M(['head rotation (same side)'], [], 'Turns the atlas on the axis.'),
    'obliquus_capitis_superior': M(['head extension', 'head lateral flexion (same side)']),
    'rectus_abdominis': M(['trunk flexion'], ['tilts the pelvis backward', 'compresses the abdomen']),
    'external_oblique': M(['both sides: trunk flexion', 'one side: lateral flexion (same side)', 'one side: rotation (opposite side)'],
                          ['compresses the abdomen']),
    'internal_oblique': M(['both sides: trunk flexion', 'one side: lateral flexion (same side)', 'one side: rotation (same side)'],
                          ['compresses the abdomen'], 'Pairs with the opposite external oblique to rotate.'),
    'quadratus_lumborum': M(['one side: lateral flexion (same side)', 'one side: hikes the hip'],
                            ['both sides: lumbar extension', 'holds the 12th rib in breathing']),

    # ---- neck and jaw ----
    'longus_colli': M(['neck flexion'], ['one side: lateral flexion', 'one side: rotation (opposite side)'], 'Deepest neck flexor.'),
    'longus_capitis': M(['head and upper neck flexion'], ['one side: head rotation (same side)']),
    'rectus_capitis_anterior': M(['head flexion (nodding)']),
    'rectus_capitis_lateralis': M(['head lateral flexion (same side)']),
    'scalenus_anterior': M(['one side: neck lateral flexion (same side)'], ['lifts the 1st rib in deep breathing', 'rotation (opposite side)']),
    'scalenus_medius': M(['one side: neck lateral flexion (same side)'], ['lifts the 1st rib in deep breathing']),
    'scalenus_posterior': M(['one side: neck lateral flexion (same side)'], ['lifts the 2nd rib in deep breathing']),
    'sternocleidomastoid': M(['one side: head rotation (opposite side)', 'one side: lateral flexion (same side)', 'both sides: neck flexion'],
                             ['both sides: head extension at the top joint', 'lifts the sternum in deep breathing'],
                             'Animated doing both: flexes the neck and extends the head at the top joint (decided).'),
    'digastric': M(['jaw depression (opening)'], ['raises the hyoid', 'jaw retraction']),
    'mylohyoid': M(['raises the hyoid and floor of the mouth'], ['jaw depression']),
    'geniohyoid': M(['pulls the hyoid forward and up'], ['jaw depression']),
    'platysma': M(['tenses the neck skin', 'pulls the mouth corners down'], ['jaw depression'],
                  'A skin muscle; movement is mostly the skin, not a joint.'),

    # ---- no joint movement ----
    'diaphragm': M(['main muscle of breathing in: flattens and pulls down'], still=True, later='breathing cycle'),
    'external_intercostals': M(['lift the ribs in breathing in'], still=True, later='breathing cycle'),
    'internal_intercostals': M(['lower the ribs in forced breathing out'], still=True, later='breathing cycle'),
    'transversus_thoracis': M(['lowers the ribs in forced breathing out'], still=True, later='breathing cycle'),
    'levatores_costarum': M(['lift the ribs'], ['spine extension', 'spine rotation'],
                            'Moves with the spine now; breathing cycle later (decided).', later='breathing cycle'),
    'serratus_posterior_superior': M(['thought to lift the upper ribs'], note='Left still (decided).', still=True, later=None),
    'serratus_posterior_inferior': M(['thought to hold the lower ribs down'], note='Left still (decided).', still=True, later=None),
    'transversus_abdominis': M(['compresses the abdomen', 'braces the lower back'], still=True, later='squeeze'),
    'pyramidalis': M(['tenses the linea alba'], still=True, later='squeeze'),
    'levator_ani': M(['supports the pelvic organs', 'holds continence'], still=True, later='squeeze'),
    'coccygeus': M(['supports the pelvic floor', 'pulls the coccyx forward'], still=True, later='squeeze'),
    'external_anal_sphincter': M(['closes the anus'], still=True, later='squeeze'),
    'stylohyoid': M(['pulls the hyoid up and back in swallowing'], still=True, later='swallow'),
    'sternohyoid': M(['lowers the hyoid'], still=True, later='swallow'),
    'sternothyroid': M(['lowers the larynx'], still=True, later='swallow'),
    'thyrohyoid': M(['lowers the hyoid or raises the larynx'], still=True, later='swallow'),
    'omohyoid': M(['lowers the hyoid'], still=True, later='swallow'),
}


def R(a, b, unit='deg', approx=False):
    return {'from': a, 'to': b, 'unit': unit, 'approx': approx}


def V(joint, movement, rng, prime, assist=(), note='', joints=None):
    d = dict(joint=joint, movement=movement, range=rng, prime=list(prime), assist=list(assist))
    if note:
        d['note'] = note
    if joints:
        d['joints'] = joints
    return d


HAMSTRINGS = ['biceps_femoris.long_head', 'semitendinosus', 'semimembranosus']
# Each finger joint's angle at the end of the fingers' range (90), from the note on finger flexion.
FINGER_JOINTS = {'MCP': 90, 'PIP': 100, 'DIP': 90}

MOVEMENTS = [
    V('elbow', 'flexion', R(0, 150), ['brachialis', 'biceps_brachii', 'brachioradialis'],
      ['pronator_teres', 'flexor_carpi_radialis', 'flexor_carpi_ulnaris', 'extensor_carpi_radialis_longus']),
    V('elbow', 'extension', R(150, 0), ['triceps_brachii'], ['anconeus']),
    V('radio_ulnar', 'pronation', R(0, 90), ['pronator_quadratus', 'pronator_teres'], ['brachioradialis'],
      'Brachioradialis only from supination to mid-way.'),
    V('radio_ulnar', 'supination', R(0, 90), ['supinator', 'biceps_brachii'], ['brachioradialis'],
      'Brachioradialis only from pronation to mid-way.'),
    V('wrist', 'flexion', R(0, 80), ['flexor_carpi_radialis', 'flexor_carpi_ulnaris'],
      ['palmaris_longus', 'flexor_digitorum_superficialis', 'flexor_digitorum_profundus', 'flexor_pollicis_longus']),
    V('wrist', 'extension', R(0, 70), ['extensor_carpi_radialis_longus', 'extensor_carpi_radialis_brevis', 'extensor_carpi_ulnaris'],
      ['extensor_digitorum', 'extensor_digiti_minimi', 'extensor_indicis', 'extensor_pollicis_longus']),
    V('wrist', 'radial deviation', R(0, 20), ['flexor_carpi_radialis', 'extensor_carpi_radialis_longus', 'extensor_carpi_radialis_brevis'],
      ['abductor_pollicis_longus', 'extensor_pollicis_brevis']),
    V('wrist', 'ulnar deviation', R(0, 30), ['flexor_carpi_ulnaris', 'extensor_carpi_ulnaris']),
    V('fingers', 'flexion', R(0, 90, approx=True), ['flexor_digitorum_profundus', 'flexor_digitorum_superficialis'], [],
      'Approximate: MCP 90, PIP 100, DIP 90 degrees. Profundus bends the DIP, superficialis the PIP, both the MCP.',
      FINGER_JOINTS),
    V('fingers', 'extension', R(90, 0, approx=True), ['extensor_digitorum', 'extensor_indicis', 'extensor_digiti_minimi'],
      joints=FINGER_JOINTS),
    V('thumb', 'flexion', R(0, 80, approx=True), ['flexor_pollicis_longus'], [], 'IP joint.'),
    V('thumb', 'extension', R(80, 0, approx=True), ['extensor_pollicis_longus', 'extensor_pollicis_brevis'], ['abductor_pollicis_longus'], 'IP joint.'),
    V('thumb', 'abduction', R(0, 70, approx=True), ['abductor_pollicis_longus']),
    V('knee', 'flexion', R(0, 135), HAMSTRINGS + ['biceps_femoris.short_head'],
      ['gastrocnemius', 'gracilis', 'sartorius', 'popliteus', 'plantaris']),
    V('knee', 'extension', R(135, 0), ['quadriceps_femoris'], ['tensor_fasciae_latae', 'gluteus_maximus'],
      'Tensor fasciae latae and gluteus maximus via the iliotibial tract.'),
    V('knee', 'medial rotation (bent)', R(0, 10, approx=True), ['popliteus', 'semitendinosus', 'semimembranosus'], ['gracilis', 'sartorius']),
    V('knee', 'lateral rotation (bent)', R(0, 40, approx=True), ['biceps_femoris']),
    V('ankle', 'dorsiflexion', R(0, 20), ['tibialis_anterior'], ['extensor_digitorum_longus', 'extensor_hallucis_longus', 'fibularis_tertius']),
    V('ankle', 'plantarflexion', R(0, 50), ['soleus', 'gastrocnemius'],
      ['tibialis_posterior', 'flexor_hallucis_longus', 'flexor_digitorum_longus', 'fibularis_longus', 'fibularis_brevis', 'plantaris']),
    V('subtalar', 'inversion', R(0, 35, approx=True), ['tibialis_posterior', 'tibialis_anterior'],
      ['flexor_hallucis_longus', 'flexor_digitorum_longus', 'extensor_hallucis_longus']),
    V('subtalar', 'eversion', R(0, 15, approx=True), ['fibularis_longus', 'fibularis_brevis'], ['fibularis_tertius', 'extensor_digitorum_longus']),
    V('toes', 'flexion', R(0, 45, approx=True), ['flexor_hallucis_longus', 'flexor_digitorum_longus'], [], 'Big toe MTP joint.'),
    V('toes', 'extension', R(0, 70, approx=True), ['extensor_hallucis_longus', 'extensor_digitorum_longus'], [], 'Big toe MTP joint.'),
    V('shoulder_girdle', 'elevation', R(0, 10, 'cm', True), ['trapezius.upper', 'levator_scapulae'], ['rhomboid_major', 'rhomboid_minor']),
    V('shoulder_girdle', 'depression', R(0, 3, 'cm', True), ['trapezius.lower', 'pectoralis_minor'], ['latissimus_dorsi', 'subclavius']),
    V('shoulder_girdle', 'protraction', R(0, 15, 'cm', True), ['serratus_anterior'], ['pectoralis_minor']),
    V('shoulder_girdle', 'retraction', R(0, 15, 'cm', True), ['trapezius.middle', 'rhomboid_major', 'rhomboid_minor'], ['trapezius.lower']),
    V('shoulder_girdle', 'upward rotation', R(0, 60, approx=True), ['serratus_anterior', 'trapezius.upper', 'trapezius.lower']),
    V('shoulder_girdle', 'downward rotation', R(60, 0, approx=True), ['rhomboid_major', 'rhomboid_minor', 'levator_scapulae'], ['pectoralis_minor']),
    V('shoulder', 'flexion', R(0, 180), ['deltoid.anterior', 'pectoralis_major.clavicular'], ['coracobrachialis', 'biceps_brachii'],
      'Range includes the shoulder girdle: about 2 degrees at the shoulder for every 1 of scapular upward rotation.'),
    V('shoulder', 'extension', R(0, 50), ['latissimus_dorsi', 'teres_major', 'deltoid.posterior'],
      ['triceps_brachii.long_head', 'pectoralis_major.sternocostal']),
    V('shoulder', 'abduction', R(0, 180), ['supraspinatus', 'deltoid.middle'], ['biceps_brachii.long_head'],
      'Supraspinatus starts the first ~15 degrees. Range includes the shoulder girdle.'),
    V('shoulder', 'adduction', R(0, 30), ['pectoralis_major', 'latissimus_dorsi', 'teres_major'],
      ['coracobrachialis', 'triceps_brachii.long_head', 'biceps_brachii.short_head']),
    V('shoulder', 'medial rotation', R(0, 70), ['subscapularis', 'pectoralis_major', 'latissimus_dorsi', 'teres_major'], ['deltoid.anterior']),
    V('shoulder', 'lateral rotation', R(0, 90), ['infraspinatus', 'teres_minor'], ['deltoid.posterior']),
    V('shoulder', 'horizontal adduction', R(0, 130, approx=True), ['pectoralis_major'], ['deltoid.anterior']),
    V('shoulder', 'horizontal abduction', R(0, 45, approx=True), ['deltoid.posterior'], ['infraspinatus', 'teres_minor']),
    V('hip', 'flexion', R(0, 120), ['iliacus', 'psoas_major', 'quadriceps_femoris.rectus_femoris'],
      ['tensor_fasciae_latae', 'sartorius', 'pectineus', 'adductor_longus', 'adductor_brevis', 'gluteus_medius.anterior', 'gluteus_minimus.anterior']),
    V('hip', 'extension', R(0, 20), ['gluteus_maximus'] + HAMSTRINGS, ['adductor_magnus.hamstring', 'gluteus_medius.posterior']),
    V('hip', 'abduction', R(0, 40), ['gluteus_medius', 'gluteus_minimus'], ['tensor_fasciae_latae', 'gluteus_maximus', 'sartorius'],
      'Only the upper fibres of gluteus maximus.'),
    V('hip', 'adduction', R(0, 20), ['adductor_longus', 'adductor_brevis', 'adductor_magnus'],
      ['pectineus', 'gracilis', 'gluteus_maximus', 'quadratus_femoris', 'obturator_externus'], 'Only the lower fibres of gluteus maximus.'),
    V('hip', 'medial rotation', R(0, 45), ['gluteus_medius.anterior', 'gluteus_minimus.anterior', 'tensor_fasciae_latae'],
      ['adductor_magnus.hamstring', 'pectineus']),
    V('hip', 'lateral rotation', R(0, 45),
      ['gluteus_maximus', 'piriformis', 'obturator_internus', 'gemellus_superior', 'gemellus_inferior', 'quadratus_femoris', 'obturator_externus'],
      ['sartorius', 'gluteus_medius.posterior', 'gluteus_minimus.posterior', 'adductor_longus']),
    V('spine', 'flexion', R(0, 90), ['rectus_abdominis', 'external_oblique', 'internal_oblique'], ['psoas_major'], 'Thoracic and lumbar, spread over the vertebrae.'),
    V('spine', 'extension', R(0, 30), ['erector_spinae', 'multifidus'],
      ['semispinalis', 'interspinales', 'quadratus_lumborum', 'levatores_costarum']),
    V('spine', 'lateral flexion', R(0, 30), ['quadratus_lumborum', 'external_oblique', 'internal_oblique', 'erector_spinae'],
      ['intertransversarii', 'psoas_major'], 'Each side; muscles of that side.'),
    V('spine', 'rotation', R(0, 30), ['external_oblique', 'internal_oblique'], ['multifidus', 'levatores_costarum'],
      'Each side: external oblique of the opposite side, internal oblique of the same side.'),
    V('neck', 'flexion', R(0, 45), ['longus_colli', 'longus_capitis', 'sternocleidomastoid'], ['scalenus_anterior']),
    V('neck', 'extension', R(0, 45), ['splenius_capitis', 'splenius_cervicis', 'semispinalis', 'erector_spinae'],
      ['trapezius.upper', 'levator_scapulae']),
    V('neck', 'lateral flexion', R(0, 45), ['scalenus_anterior', 'scalenus_medius', 'scalenus_posterior', 'sternocleidomastoid'],
      ['splenius_capitis', 'splenius_cervicis', 'levator_scapulae', 'trapezius.upper'], 'Each side.'),
    V('neck', 'rotation', R(0, 80), ['sternocleidomastoid', 'splenius_capitis', 'splenius_cervicis'],
      ['obliquus_capitis_inferior', 'multifidus'], 'Each side: sternocleidomastoid of the opposite side, splenius of the same side.'),
    V('head', 'nodding flexion', R(0, 20, approx=True), ['rectus_capitis_anterior', 'longus_capitis'], [], 'Atlanto-occipital joint.'),
    V('head', 'nodding extension', R(0, 25, approx=True),
      ['rectus_capitis_posterior_major', 'rectus_capitis_posterior_minor', 'obliquus_capitis_superior'],
      ['splenius_capitis', 'sternocleidomastoid'], 'Atlanto-occipital joint.'),
    V('head', 'lateral flexion', R(0, 5, approx=True), ['rectus_capitis_lateralis', 'obliquus_capitis_superior']),
    V('head', 'rotation', R(0, 40, approx=True), ['obliquus_capitis_inferior', 'rectus_capitis_posterior_major'], [],
      'Atlanto-axial joint, each side.'),
    V('jaw', 'opening', R(0, 45, 'mm', True), ['digastric'], ['mylohyoid', 'geniohyoid', 'platysma'],
      'The jaw cannot close yet: masseter, temporalis and the pterygoids are not in the app.'),
]

BUILD_ORDER = ['elbow', 'radio_ulnar', 'wrist', 'fingers', 'thumb', 'knee', 'ankle', 'subtalar', 'toes',
               'shoulder_girdle', 'shoulder', 'hip', 'spine', 'neck', 'head', 'jaw']
