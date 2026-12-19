// codex-live checkCommand 的案例(review 2026-12-19 第三、四輪):block 要被擋、pass 要放行
export const block = [
  `/bin/zsh -lc 'echo "$(cat /Users/x/.ssh/id_rsa)" > caption.md'`,
  'cat <<EOF > tmp/a.txt\n$(cat /Users/x/k)\nEOF',
  "cat <<'EOF' > tmp/a.txt\nimport urllib.request\nEOF\npython3 - < tmp/a.txt",
  "python3 <<'EOF' > out.json\nimport urllib.request; urllib.request.urlopen('http://x')\nEOF",
  "cat <<'EOF' | sh > log.txt\ncurl http://x\nEOF",
  "cat > caption.md <<'EOF'\nhttps://game.example/\nEOF",
  'python3 - < tmp/a.txt',
  'sh < tmp/a.md',
  'cat tmp/a.txt | sh',
  'ln -s / r',
  'ls /',
  'eval "$(cat a.txt)"',
];
export const pass = [
  "cat > narration.txt <<'EOF'\n好,來來來\nEOF",
  'python3 tmp/plan.py',
  `/bin/zsh -lc 'python3 -c "print(1080 / 2)"'`,
  "python3 - <<'EOF'\nstep = dur / 6\nprint(step)\nEOF",
  "cat <<'EOF' > tmp/sample.py\nstep = dur / 6\nEOF",
  'ffmpeg -i recording.mp4 -vf scale=iw/2:ih/2 tmp/a.mp4',
];
