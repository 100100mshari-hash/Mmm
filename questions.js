// يُعدَّل البنك من لوحة المشرف.
const fs=require('fs'),path=require('path'),z=require('zlib');
const raw=z.gunzipSync(Buffer.from(fs.readFileSync(path.join(__dirname,'bank.dat'),'utf8'),'base64')).toString();
module.exports=()=>JSON.parse(raw);
