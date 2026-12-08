The rename is finished and Skycast is running at http://localhost:5173 with all 19 of your cities.

- **Folder:** the project now lives in `~/code/skycast`, on main with #9 pulled in.
- **Background services:** the old `com.example.weatherboard.*` ones are gone. `com.example.skycast.server` is running and `com.example.skycast.forecast` is scheduled for 06:00.
- **Data and logs:** moved to `~/Library/Application Support/skycast` and `~/Library/Logs/skycast`.
- **6:00 forecast:** I did a test run that prints the message without sending it, and it still lists your 4 active alerts.
- **Editor settings for this project:** I copied them over to the new folder, so VS Code still has them there.

To get the dashboard in your Dock, open http://localhost:5173 in Chrome, then ⋮ > Cast, save and share > **Install Skycast...**

Open future terminals in `~/code/skycast`.
