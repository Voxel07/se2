/** Works out frames per second while something moves. Pure, for the 3D view. */
export class FrameRate {
  private from?: number
  private last = 0
  private frames = 0

  /** Takes the time of each frame in ms. Returns a number about twice a second. */
  tick(now: number): number | undefined {
    // After a pause this long the page was in the background, which says nothing.
    if (this.from === undefined || now - this.last > 2000) {
      this.from = this.last = now
      this.frames = 0
      return
    }
    this.last = now
    this.frames++
    const time = now - this.from
    if (time < 500) return
    const rate = (this.frames * 1000) / time
    this.from = now
    this.frames = 0
    return rate
  }
  stop() { this.from = undefined }
}
