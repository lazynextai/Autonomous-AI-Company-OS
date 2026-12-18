"""Preserve the installed health job and run a separate, silent local backup check."""
import os
from pathlib import Path
import subprocess
import sys


def check():
    program = Path(__file__).resolve().with_name("coordinator.py")
    command = [sys.executable, "-I", "-S", "-B", program, "--health"]
    clean = {"HOME": "/var/empty", "PATH": "/usr/bin:/bin", "LANG": "C", "LC_ALL": "C"}
    # Do not pass the old job's credentials, pipes or output into the verifier.
    return subprocess.Popen(command, cwd="/", env=clean, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            close_fds=True, start_new_session=True)


def main():
    if len(sys.argv) != 3 or not all(os.path.isabs(a) for a in sys.argv[1:]):
        return 2
    # This is the existing health program with its original arguments.
    # Its exit status and logging remain independent of offline verification.
    try:
        health = subprocess.Popen(sys.argv[1:], close_fds=True)
    except OSError:
        health = None
    try:
        reader = check()
        try:
            reader.wait(timeout=800)
        except subprocess.TimeoutExpired:
            reader.kill()
            reader.wait()
    except OSError:
        pass
    return health.wait() if health is not None else 1


if __name__ == "__main__":
    sys.exit(main())
