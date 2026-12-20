/* where the panel goes: right of the player, else left of it, else the top right corner */
self.__gsdPlace = (player, view, size) => {
  const gap = 8;
  let left = view.width - size.width - gap;
  if (player) {
    if (player.right + gap + size.width <= view.width) {
      left = player.right + gap;
    }
    else if (player.left - gap - size.width >= 0) {
      left = player.left - gap - size.width;
    }
  }
  const top = Math.min(Math.max(player ? player.top : gap, gap), Math.max(gap, view.height - size.height - gap));
  return {left, top};
};
