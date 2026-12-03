import re, sqlite3, sys
src, dst = sys.argv[1], sys.argv[2]
txt = open(src, encoding='utf-8', errors='replace').read()
db = sqlite3.connect(dst)
cols = {}
for m in re.finditer(r"CREATE TABLE `(\w+)` \((.*?)\n\) ENGINE", txt, re.S):
    t = m.group(1); cs = re.findall(r"^\s+`(\w+)`", m.group(2), re.M); cols[t] = cs
    db.execute(f'CREATE TABLE "{t}" ({",".join(chr(34)+c+chr(34) for c in cs)})')
ESC = {'0':'\0','n':'\n','r':'\r','t':'\t','Z':'\x1a','b':'\b'}
def parse(s, i):
    rows=[]; n=len(s)
    while i<n:
        while i<n and s[i] in ' ,\n': i+=1
        if i>=n or s[i]==';': break
        assert s[i]=='(', s[i:i+40]; i+=1; row=[]
        while True:
            while s[i]==' ': i+=1
            if s[i]=="'":
                i+=1; buf=[]
                while True:
                    c=s[i]
                    if c=='\\': buf.append(ESC.get(s[i+1], s[i+1])); i+=2
                    elif c=="'":
                        if s[i+1]=="'": buf.append("'"); i+=2
                        else: i+=1; break
                    else: buf.append(c); i+=1
                row.append(''.join(buf))
            else:
                j=i
                while s[i] not in ',)': i+=1
                v=s[j:i].strip()
                row.append(None if v=='NULL' else (int(v) if re.fullmatch(r'-?\d+',v) else (float(v) if re.fullmatch(r'-?[\d.eE+-]+',v) else v)))
            if s[i]==',': i+=1; continue
            if s[i]==')': i+=1; break
        rows.append(row)
    return rows
for m in re.finditer(r"INSERT INTO `(\w+)` VALUES ", txt):
    t=m.group(1); end=txt.index(";\n", m.end())
    rows=parse(txt[m.end():end+1], 0)
    db.executemany(f'INSERT INTO "{t}" VALUES ({",".join("?"*len(rows[0]))})', rows)
    print(t, len(rows), cols[t])
db.commit()
