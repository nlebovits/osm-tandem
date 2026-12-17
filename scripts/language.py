"""Language for Tandem's command-line messages."""

import os


def tr(english, spanish):
    return spanish if os.environ.get("TANDEM_LANGUAGE") == "es" else english
