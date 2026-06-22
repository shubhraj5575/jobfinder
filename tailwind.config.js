/** @type {import('tailwindcss').Config} */
export default {
  content: ["./client/index.html", "./client/src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Application pipeline stage accents
        stage: {
          saved: "#64748b",
          applied: "#3b82f6",
          interviewing: "#8b5cf6",
          offer: "#10b981",
          rejected: "#ef4444",
        },
      },
    },
  },
  plugins: [],
};
