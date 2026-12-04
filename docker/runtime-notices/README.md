# Container runtime notices

This directory covers components in the pinned Nginx Alpine runtime image.
The versions, package declarations and upstream build recipes are listed in
[packages.tsv](packages.tsv). Installed package names and versions are the same
on amd64 and arm64. The Nginx packages carry their original notices in
`/usr/share/licenses/nginx*` in the container.

Alpine's `alpine-release` and `alpine-keys` packages contain release data and
public signing keys. Their pinned recipes declare MIT and are linked in the
inventory. The Alpine CA package contains Mozilla's certificate data and
Alpine's utilities. Its original source archive is included with the runtime
sources. Other upstream notices are reproduced in the package origin
directories.

For the corresponding source of the GPL, LGPL and MPL components in this
runtime, see the release's `-sources` image in the same Docker Hub repository.
The image contains `/alpine-corresponding-sources.tar.gz` with the matching
recipes and checked source files for amd64 and arm64.
