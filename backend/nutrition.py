"""Pure calculations. Calories are kcal; nutrients and portions are grams."""
ACTIVITY = {"sedentary": 1.2, "light": 1.375, "moderate": 1.55, "high": 1.725}
GOALS = {"lose": .85, "maintain": 1.0, "gain": 1.1}
NUTRIENTS = ("calories", "protein", "fat", "carbs")
WALK_PACES = {
    "slow": {"met": 2.8, "speed_kmh": 3.5},
    "normal": {"met": 3.8, "speed_kmh": 5.0},
    "brisk": {"met": 4.8, "speed_kmh": 6.0},
}


def walking_estimate(weight, height, pace, minutes=None, steps=None):
    """Approximate NET kcal above rest, not total expenditure.

    MET: 2024 Adult Compendium, level walking. Step length = height * .415
    is an explicit product heuristic, not a measured personal stride.
    """
    config = WALK_PACES[pace]
    distance = steps * height * .415 / 100000 if steps is not None else config["speed_kmh"] * minutes / 60
    duration = distance / config["speed_kmh"] * 60 if steps is not None else minutes
    if not 0 < duration <= 1440:
        raise ValueError("Расчётная длительность должна быть не больше суток")
    return {"calories": round((config["met"] - 1) * weight * duration / 60, 2),
            "estimated_minutes": round(duration, 2), "distance_km": round(distance, 3),
            "met": config["met"], "weight_kg": weight, "height_cm": height}


def estimate(profile):
    resting = (10 * profile["weight"] + 6.25 * profile["height"] - 5 * profile["age"]
               + (5 if profile["sex"] == "male" else -161))
    maintenance = round(resting * ACTIVITY[profile["activity"]])
    floor = 1500 if profile["sex"] == "male" else 1200
    target = profile.get("target_override") or max(floor, round(maintenance * GOALS[profile["goal"]]))
    return {"resting": round(resting), "maintenance": maintenance, "target": target}


def portion(product, grams):
    return {key: product[key] * grams / 100 for key in NUTRIENTS}


def totals(entries):
    return {key: round(sum(entry[key] for entry in entries), 2) for key in NUTRIENTS}
