import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import export_detector


def test_cpu_session_exits_3():
    assert export_detector.CPU_SESSION_CODE == 3
