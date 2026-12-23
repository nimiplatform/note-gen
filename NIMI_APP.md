# NoteGen

Open **New note** in NoteGen on your PC, name the file and start writing in Markdown. Type `/` on a blank line and choose **Summarize** to draft a summary of the current note. Review the suggestion and accept it to keep it in the file.

To use chat or summarize a note, choose a text model with the Nimi button at the edge of the window. Search, transcription and read-aloud have separate choices. A cloud model receives the content you submit.

## Save a picture or recording

In **Records**, use **Import screenshot file** to choose an existing screenshot. With image recognition enabled, NoteGen uses the local OCR model to extract text. You can still save the screenshot without a model. For other pictures, the image button can send the picture or its recognized text to your chat model. Turn off **Image Recognition** to skip that step. Image hosting, if enabled separately, can also receive those pictures.

Click the microphone to start or stop recording. Double-click it to choose an audio file. If a transcript is unavailable, you can play the saved audio, choose a transcription model and try again from the record. With **Local only** in audio settings, transcription requires a local model. If you select a cloud model, choose **Use selected model** to allow it to receive the audio.

## Work in your browser

Before signing in, you can edit and preview a Markdown draft. NoteGen saves the filename and text in this browser. Closing the tab, signing in or signing out leaves the draft here. Signing in does not upload it to your PC workspace.

Anyone using the same browser profile may see your guest draft. On a shared device, choose **Download .md** if you need a copy, then choose **New** to replace the saved draft with a blank note. If the browser cannot save the change, the previous draft may still be visible.

To open your PC workspace, keep NoteGen and Nimi Home open on your primary PC and sign in to the Web App with the same Nimi account. In Home, allow the browser to list and read notes in the PC workspace. Saving changes and creating files have separate permissions. Open a note in the file list to edit it or summarize it. If the connection drops, keep the tab open while editing, reconnect from the Nimi recovery bar or edge button, then save your draft.

## Your notes and data

The desktop workspace holds your Markdown files and attachments. The default folder is `article` in the NoteGen desktop profile. You can choose another folder on the PC. Records and conversations are stored in the profile's `note.db` database. Their images, thumbnails and audio stay alongside it on the PC. The browser reads and writes permitted Markdown files on that same PC through NoteGen. Nimi keeps App preferences for the current account and registration. Back up the workspace and application profile together.

System screen capture, external sync and native plugins are unavailable in this edition. NoteGen is developed by codexu and contributors and is licensed under GNU GPL v3. [Help and issues](https://github.com/nimiplatform/note-gen/issues).
