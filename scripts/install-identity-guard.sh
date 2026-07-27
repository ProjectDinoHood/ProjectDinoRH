#!/bin/sh
set -eu

git config --local user.name 'Project DINO'
git config --local user.email 'git@projectdino.invalid'
git config --local user.useConfigOnly true
git config --local core.hooksPath .githooks

echo 'Project DINO repository-local identity guard installed.'
