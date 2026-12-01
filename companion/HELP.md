## A module for controlling spotify via the Web API.

### Setup

Go to [here](https://developer.spotify.com/dashboard/applications) and create an application.  
Copy the Client ID and Client Secret and add them to the config boxes.  
Set https://bitfocus.github.io/companion-module-spotify-remote/ as your Redirect URL both in the Config and on the spotify application you created.  
When you save the modules config a URL will be placed on in the auth URL config box, make sure to refresh to load it, go to this URL and then copy the Approval Code into the config.  
This time when you save the config an Access Token and Refresh Token will be wrote to the config.  
Now go assign the "Write the ID of the current Active Device to config" button, start playing music on the device you wish to control and then press the button you just assigned.  
The module is now fully configured and should work without issue.

### Polling and rate limits

The module polls the Spotify API for the playback state at one of two rates:

- **API Poll Interval while playing** (default 3 seconds): used while music is playing.
- **API Poll Interval while idle** (default 60 seconds, 10 to 3600): used while playback is paused, stopped or there is no active device.

The rate switches as soon as a poll sees playback start or stop. After any action from this module (play, pause, skip, volume and so on) it also polls about 1 second later, so buttons update quickly even when idle.

All connections that use the same Spotify application share one rate limit. If Spotify answers with "too many requests" (HTTP 429), the module pauses polling for the time Spotify asks for (or, if it gives none, for 30 seconds, doubling on each repeat up to 15 minutes) and shows "Rate limited by Spotify, retrying in N s" as a warning. Actions you press during this time are still sent once, but do not restart polling early. If you run several connections on one Spotify application, raise the intervals or give each connection its own application.

If you have an issues with the module please open an issue on the module's GitHub repo or message Peter Stather on the official Slack.
