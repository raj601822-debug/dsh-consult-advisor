# CSV 行解析

`src/csv.js` 的 `parseCsvLine` 目前只是按逗号 `split`，无法处理带引号的字段。
数据里有这些形态：

```
name,note
"Zhang, San","said ""hi"""
"line1
line2",plain
,empty,
```

请把 `parseCsvLine` 改成能正确解析上面这些情况。要求：

- 字段用双引号包裹时，内部的逗号不算分隔符；
- `""` 表示一个字面量的双引号；
- 引号字段里可以有换行（此时传入的整段文本应包含换行）；
- 未加引号的字段保持原样（**不要**擅自 trim——空字段必须仍是空字符串）；
- 导出名 `parseCsvLine` 不变。

`test/csv.test.mjs` 已经存在，请让它通过，并补上你自己想到的边界用例。
工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
