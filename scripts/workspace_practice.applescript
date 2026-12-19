-- Local launch only. Never accept a URL or execute a user-supplied command.
on run
  set homePath to POSIX path of (path to home folder)
  set sourceFile to homePath & ".lazynext/workspace/practice.py"
  try
    do shell script "/usr/bin/python3 -IB " & quoted form of sourceFile
  on error
    display dialog "Lazynext Practice could not start. Check that the private helper is installed on this Mac." buttons {"Done"} default button "Done" with title "Lazynext Practice"
  end try
end run
