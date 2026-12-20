# Genre Groups

Volumio plugin that groups library genres under a smaller set of main genres. Browsing, playing, or searching a main genre also finds tracks tagged with its sub-genres. The genre tags in the music files are not changed.

## Features

- **Genres** lists the main genres, plus **Other** for library genres that are not mapped
- Opening a main genre shows its sub-genres and the combined artists and albums
- Playing a main genre queues every track from those sub-genres
- Search for a main genre returns that genre and the matching albums and tracks
- A compound tag such as `Hip-Hop, R&B` can be found under more than one main genre
- Plugin settings edit the main genres and their sub-genres

## Requirements

- Volumio 3 with an MPD music library
- SSH access to the Volumio device

## Installation

Install with the [official Volumio plugin workflow](https://developers.volumio.com/plugins/writing-a-plugin). Do **not** use `volumio plugin init`. The plugin is already complete in this repo.

On the Volumio device, once:

```bash
ssh volumio@YOUR_VOLUMIO_IP
git clone https://github.com/volumio/volumio-plugins-sources.git
```

From the root of this repo:

```bash
scp -r volumio_plugins/music_service/genre_groups \
  volumio@YOUR_VOLUMIO_IP:~/volumio-plugins-sources/genre_groups
```

Back on the Volumio device:

```bash
cd ~/volumio-plugins-sources/genre_groups
npm install
chmod +x install.sh uninstall.sh

# Fresh Volumio install only:
sudo mkdir -p /data/plugins/music_service/genre_groups
sudo chown -R volumio:volumio /data/plugins/music_service/genre_groups

volumio plugin refresh
volumio vrestart
```

Then enable **Plugins → Music Services → Genre Groups**.

The mapping is stored at `/data/configuration/music_service/genre_groups/genre-map.json`.

## Settings

| Setting | Description | Default |
|---------|-------------|---------|
| **Use genre groups** | Show main genres in Genres and search. Off restores the original genre list | On |
| **Show sub-genres under each main genre** | List the library genres that belong to a main genre | On |
| **Scan library** | Read the current MPD genre list and show unmapped names | |
| **Add main genre** | Add an empty main genre. Reopen settings to edit it | |
| **Download mapping** | Download the current mapping as `genre-map.json` | |
| **Upload mapping** | Open a page with a file picker. The uploaded JSON replaces the mapping | |

The Volumio settings form cannot receive a file, so download and upload use a small page on the Volumio device. The plugin serves that page on port `3091`, or the next free port up to `3100`. The settings page shows the address. While the plugin is enabled, that page is reachable on the local network.

Each main genre has its own settings section. Sub-genres are one library genre per line. A compound tag can also belong to other main genres. Those extra main genres are stored in the mapping JSON as `also`. Saving the text field keeps `also` for every name that stays in the list. To change `also`, download the JSON, edit it, and upload it again.

After adding, removing, or uploading, reopen the settings page. Volumio does not redraw the page in place. The sub-genre field is a single text box, so a large edit is easier in the downloaded JSON. An upload larger than 1 MB is rejected.

## Browse addresses

| Page | URI |
|------|-----|
| Main genres | `genres://` |
| One main genre | `genres://Hip%20Hop` |
| One library genre | `genres://Hip%20Hop/~/Hip-Hop` |
| Artist in that genre | `genres://Hip%20Hop/~/Hip-Hop/Artist` |
| Album in that genre | `genres://Hip%20Hop/~/Hip-Hop/Artist/Album` |

`GET /api/v1/browse?uri=genres://` and `GET /api/v1/search?query=Hip%20Hop` use the same grouping while the plugin is enabled.

## Name matching

`Hip-Hop`, `Hip Hop`, and `HipHop` are treated as the same name when a search or a main genre is matched. The MPD lookup still uses the exact library string, so `Rap` does not match a different genre that merely contains those letters.

## License

GPL-3.0
