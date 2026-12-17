# Data protection: what to check before real use

This is a list to take to somebody who knows the law, not legal advice. It was put together in December 2026 from the summaries linked below, not from the law's own text.

Rwanda's law is Law No. 058/2021 of 13 October 2021 on the protection of personal data and privacy. The National Cyber Security Authority (NCSA) supervises it through its Data Protection and Privacy Office.

## What the app keeps about people

| What | Whose | Who can read it | How long |
| --- | --- | --- | --- |
| Name, email, phone number, role | People who work on the farm | Names: everyone on the farm. Email and phone: owner and managers | Until removed by hand |
| What each person recorded, and when | The same | Owner and managers (change log) | No limit |
| Visitors: name, phone, purpose, contact with other poultry | Visitors | Owner, managers, whoever wrote it down | 90 days on phones, no limit on the server |
| Vet's name and phone | The vet | Owner and managers | No limit |
| Type of phone and browser, last contact, errors in the app | People who work on the farm | Owner and managers | Errors 90 days, phones one year |
| Photos, without location data | Houses and papers, possibly people in them | Those who may see the house | No limit |

## To decide or do

1. **Registration.** Controllers and processors of personal data register with the NCSA. Ask whether a farm of this size has to, and register before the first real record if so.
2. **Where the data is.** Supabase and PowerSync Cloud have no region in Rwanda as far as we know. Storing personal data outside Rwanda needs a registration certificate that allows it (article 50), and sending it abroad needs one of the grounds in article 48, such as consent or a contract. If that is not wanted, the same Docker stack can run on a server in Rwanda.
3. **Agreements with the hosts.** Sign the data processing agreements of Supabase, PowerSync, the web host and the mail provider.
4. **Tell people.** Workers and visitors should know what is written down, why, for how long and whom to ask. A notice at the gate and a line in the work agreement may be enough. Ask.
5. **How long to keep it.** Choose a limit for visitors and for people who left. The app has none on the server yet.
6. **When something goes wrong.** Decide who reports a leak to the NCSA and to the people concerned, and how fast. One source gives 48 hours, another says that the law sets no exact time. Check this in the text of the law.
7. **Requests.** Somebody may ask to see or correct what is kept about them. The change log and the People page help with this. Deleting a person's name from old records is not built.

## What is already in place

Access by role on the server and on each phone, two-step login for the owner, encryption on the way (HTTPS), photos without location data, phones of removed people that clear themselves, and colleagues' phone numbers that are never stored on a phone. Backups hold everything in readable form: keep them on an encrypted disk that few people can open.

## Sources

- PwC Rwanda, [Navigating cross-border data transfer](https://www.pwc.com/rw/en/assets/pdf/legal-alert-navigating-cross-border-data-transfer.pdf)
- DLA Piper, [Data protection laws of the world: Rwanda](https://www.dlapiperdataprotection.com/?c=RW&t=law)
- Hogan Lovells, [Key features of the new Rwandan data protection law](https://www.hoganlovells.com/en/publications/key-features-of-the-new-rwandan-data-protection-law)
- Dark Reading, [Navigating Rwanda's new data protection law](https://www.darkreading.com/cyber-risk/navigating-rwanda-new-data-protection-law)
