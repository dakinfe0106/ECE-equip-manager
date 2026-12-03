def normalize_text(value: str) -> str:
    return value.strip()


def name_key(value: str) -> str:
    """Comparison key for names: lowercase letters and digits, minus one trailing "s".

    "Multi-meters", "multimeter" and "Multimeter" all give "multimeter".
    """
    key = "".join(character for character in value.casefold() if character.isalnum())
    if len(key) > 1 and key.endswith("s"):
        key = key[:-1]
    return key
