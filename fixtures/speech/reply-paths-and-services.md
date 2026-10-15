The rename is finished and HabitLog is running at http://localhost:4747 with all 19 of your attempts.

- **Folder:** the project now lives in `~/code/habitlog`, on main with #9 pulled in.
- **Background services:** the old `ai.habittracker.*` ones are gone. `ai.habitlog.server` is running and `ai.habitlog.notify` is scheduled for 07:00.
- **Data and logs:** moved to `~/Library/Application Support/habitlog` and `~/Library/Logs/habitlog`.
- **7:00 reminder:** I did a test run that prints the message without sending it, and it still lists your 4 due redos.
- **My notes for this project:** I copied them over to the new folder, so future sessions there still have them.

To get the app in your Dock, open http://localhost:4747 in Chrome, then ⋮ > Cast, save and share > **Install HabitLog...**

Start future Claude sessions in `~/code/habitlog`.
