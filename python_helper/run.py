
import time
import datetime
import subprocess
from pathlib import Path

# Date/time constant (ISO8601 or "YYYY-MM-DD HH:MM:SS")
DATE_TIME_STR = "2026-05-31T12:50:00"
DATE_TIME = datetime.datetime.fromisoformat(DATE_TIME_STR)

# Loop time in minutes
LOOPTIME_MINUTES = 5


def run_powershell():
	base = Path(__file__).parent
	script = base / "powershell" / "mouse_runner.ps1"
	arg = base / "powershell" / "run.txt"
	# call PowerShell script with Bypass execution policy
	try:
		subprocess.run([
			"powershell",
			"-ExecutionPolicy",
			"Bypass",
			"-File",
			str(script),
			str(arg),
		], check=True)
	except Exception:
		# swallow exceptions to keep looping; in real use log the error
		pass


def main():
	while True:
		now = datetime.datetime.now()
		# print current time and target time for debugging
		print(f"Current time: {now}, Target time: {DATE_TIME}")
		if now >= DATE_TIME:
			run_powershell()
			break
		time.sleep(LOOPTIME_MINUTES * 60)


if __name__ == "__main__":
	main()
