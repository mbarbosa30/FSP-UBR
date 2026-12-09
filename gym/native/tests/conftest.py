"""Puts gym/ on the path so the folder imports as the package `native`, the way it will inside robot-gym."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
