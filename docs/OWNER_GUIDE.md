# Owner guide (Hinglish)

Admin panel: aapka private link (Cloudflare). Isse sirf aap kholo. Login = apna **owner** username + password.

## Roz / mahine ke kaam

| Kaam | Kaise |
|---|---|
| Naye teachers banana | Panel -> **Add Teachers** -> ek line me ek username -> **Plan** (Monthly / Half-Yearly / Yearly / Pending / Custom days) -> **Create Accounts**. Jo passwords dikhen unhe **turant** CSV me download ya copy karo (dobara nahi dikhenge). Har teacher ko uska username + password alag se bhejo. |
| Payment aayi (monthly / half-yearly / yearly) | **Teachers** -> uske saamne **Renew** -> plan chuno: **Monthly = 30 din**, **Half-Yearly = 183 din**, **Yearly = 365 din**. Click karne se pehle naya expiry date dikhta hai. Account Active ho jata hai; abhi ke baki din bhi nahi jate (naye din purani expiry ke baad jodte hain, expire ho chuka ho to aaj se). |
| Payment nahi aayi / access rokna | **Suspend**. 2 minute ke andar uski app lock ho jati hai. Wapas dena ho to **Activate** ya **Renew**. |
| Teacher password bhool gaya | **Reset Password** -> **Apply** -> naya password teacher ko bhejo. Teacher baad me app me **Change Password** se apna rakh sakta hai. |
| Kisi ko hamesha ke liye hatana | **Delete** (username type karna padta hai). Sirf rokna ho to Suspend karo. |
| Kya hua dekhna | **Audit Log** tab: kisne, kab, kisko, kya kiya. |

Status matlab: **Active** = chal raha hai - **Pending** = account bana par abhi activate nahi - **Suspended** = aapne roka -
**Expired** = expiry date nikal gayi.

Teacher ko ye batao: app har baar password maangegi. Password ke aage-peeche ka space ignore hota hai. Internet chala
jaye to app 24 ghante tak chalti rehti hai.

## Apna owner account safe rakhna
1. Mazboot, unique password; password manager me rakho.
2. **Spare owner account** banao (zaroori): Supabase -> Authentication -> Users -> Add user -> `backup_owner@pollverse.example`
   + password + *Auto Confirm User*. Phir SQL Editor me:
   `update public.profiles set role='owner', status='active', expires_at=null where username='backup_owner';`
   Credentials alag, safe jagah rakho. Agar main owner ka password kho jaye to spare se panel me jaake kaam chal jayega.
3. Owner ka password panel se reset nahi hota (owner accounts protected hain). Zaroorat pade to spare owner se login karo, Supabase me purana owner user delete karke dobara banao aur upar wali SQL (role='owner') chalao.
4. Supabase **database password**, **service/secret key**, ya kisi teacher ka password kisi ko (mujhe bhi) mat bhejo.

## Backup (Free plan me automatic backup nahi hai)
Mahine me ek baar (ya bade badlav ke baad):
1. Supabase -> **Table Editor** -> `profiles` -> upar **Export** -> *Export to CSV*. File safe jagah rakho.
2. SQL Editor me `select * from public.audit_log order by id;` chalao -> neeche **Export** -> CSV.
3. (Optional) Panel ke **Add Teachers** ka CSV (jisme passwords the) alag, safe rakho ya delete kar do.

Recovery: agar sab kuch ud jaye - naya Supabase project banao, `001_init.sql` aur `002_admin.sql` chalao, function deploy
karo, owner banao, phir panel se teachers dobara banao (naye passwords). CSV se purani expiry dates dekh kar set kar do.

## Supabase Free plan ki baatein
- Project **1 hafta bilkul inactive** rahe to pause ho jata hai. Teachers roz login karte hain to nahi hoga. Agar
  chutti ke baad app me "Something went wrong" aaye, to Supabase dashboard kholo: pause dikhe to **Restore / Unpause** dabao.
- 500 MB database, 50,000 monthly users, 500,000 function calls: 40-50 teachers ke liye bahut kam use hota hai.
- Free plan pe automatic backup nahi, isliye upar wala backup zaroor lo.

## Live hone se pehle checklist
- [ ] `test01`, `test02` jaise test accounts **Delete** kiye.
- [ ] Spare owner account bana liya.
- [ ] Windows PC par (smart board) `.exe` test kiya: login, poll, bubble, CSV.
- [ ] Teachers ko username/password alag-alag bheje (ek hi group me sabka nahi).
- [ ] Pehla backup liya.
- [ ] Admin panel ka link sirf aapke paas hai.

## Agar kuch toot jaye
| Dikkat | Dekho |
|---|---|
| Teacher: "Incorrect Username Or Password" | Username chhote letters me? Password sahi? Na mile to **Reset Password**. |
| Teacher: "Awaiting Activation / Suspended / Expired" | Panel me status dekho -> **Renew** ya **Activate**. |
| Panel: "Could not load teachers" | Apna session khatam ho gaya (dubara sign in), ya Supabase paused. |
| Add Teachers / Reset fail | Supabase -> Edge Functions -> `admin-users` -> Logs dekho; "Verify JWT" OFF hona chahiye. |
| Teacher ki app lock ho gayi class ke beech | Status check karo; expiry nikal gayi ho to Renew (app me dobara login). |
