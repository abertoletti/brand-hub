#!/bin/bash

set -o xtrace

docker rmi localhost/postiz || true
docker build --target production -t localhost/postiz .
docker build --target source -t localhost/postiz-devcontainer .
