/** Whether the system asks for less motion: what would glide or slide is there at once. */
export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
