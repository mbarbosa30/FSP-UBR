"""The v6 candidate's class list and how every data source lands in it.

Order matters: output channel i of the deployed detector is CLASSES[i]. The list comes from the deployment owner
(it is their model's class order, ASSUMED correct until read from the model's own metadata; see classmaps/import_classes.py).

Coverage, by class (what can label it, and what cannot):

  class         synthetic (our renderer)                       COCO 2017 (real photos)
  person        yes: walking, standing, crouched people        yes: person
  person_lying  yes, with the v6 extras (a body lying flat)    NO class in COCO
  backpack      yes: the left-bag anomaly                      yes: backpack
  handbag       yes, with the v6 extras                        yes: handbag
  suitcase      yes, with the v6 extras                        yes: suitcase
  dog           yes: one of three animal kinds (dog)           yes: dog   (fox and boar are left unlabelled)
  car           yes: cars and vans in the site scenes          yes: car
  truck         yes: the port's trailer truck (one model)      yes: truck
  box           yes: cardboard box among the clutter props     NO class in COCO
  object        ASSUMED catch-all: other clutter and left      NO class in COCO
                items (pallet, cone, barrel, bin, tyre,
                jerrycan, ladder). What the deployed model
                means by "object" is not known: settle it
                from its detections on the labelled field clips.

The synthetic side reads `kind` from boxes.json, which the simulator started writing with the v6 extras. Captures made before
that have no `kind`, so car, truck, dog and box cannot be told apart in them: they come out unlabelled, never guessed.
"""
CLASSES = ["person", "person_lying", "backpack", "handbag", "suitcase", "dog", "car", "truck", "box", "object"]

# COCO 2017 category name -> class (the rest of the 80 are not ours and stay unlabelled)
COCO_TO_CLASS = {"person": "person", "backpack": "backpack", "handbag": "handbag", "suitcase": "suitcase",
                 "dog": "dog", "car": "car", "truck": "truck"}
COCO_UNCOVERED = [c for c in CLASSES if c not in COCO_TO_CLASS.values()]   # person_lying, box, object

OTHER_CLUTTER = {"pallet", "cone", "barrel", "bin", "tyre"}
OTHER_LEFT_ITEMS = {"jerrycan", "ladder"}
# sim class ids (simulator/src/c-robots.js CLASSES)
SIM_VEHICLE, SIM_PERSON, SIM_ROBOT, SIM_CLUTTER, SIM_ANIMAL, SIM_ANOMALY = 5, 6, 7, 12, 13, 14


def synth_name(b, clutter_other="object"):
    """Class name for one boxes.json entry, or None when it has no class here (the box is then dropped, not guessed).

    clutter_other: 'object' puts the other props and left items in 'object' (ASSUMED); 'ignore' leaves them unlabelled."""
    cid, kind, change = b.get("class_id"), b.get("kind"), b.get("change")
    other = "object" if clutter_other == "object" else None
    if cid == SIM_PERSON:
        return "person_lying" if kind == "person_lying" else "person"
    if cid == SIM_VEHICLE:
        return {"car": "car", "van": "car", "truck": "truck"}.get(kind)   # boats, aircraft and untagged vehicles: unlabelled
    if cid == SIM_ANIMAL:
        return "dog" if kind == "dog" else None                              # fox, boar, untagged: unlabelled
    if cid == SIM_CLUTTER:
        if kind == "box":
            return "box"
        return other if kind in OTHER_CLUTTER else None
    if cid == SIM_ANOMALY:
        what = change or kind
        if what in ("bag", "backpack"):
            return "backpack"
        if what in ("suitcase", "handbag"):
            return what
        if what in OTHER_LEFT_ITEMS:
            return other
        return None                                                          # spill, fence_cut: not a v6 class
    return None                                                              # robots and everything else
