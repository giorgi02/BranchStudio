# Branch Studio

Visual Studio-ს **Manage Branches** ფანჯრის მსგავსი extension VS Code-ისთვის: ბრენჩების ხე Side Bar-ში, კომიტების გრაფი კი რედაქტორის ტაბში.

## გახსნა

- მარცხენა ზოლში (Activity Bar) **Branch Studio**-ს ხატულა, ან
- Source Control პანელის სათაურში ბრენჩის ღილაკი, ან
- `F1` → **Branch Studio: Manage Branches**

## გამოყენება

| მოქმედება | შედეგი |
| --- | --- |
| დაჭერა ბრენჩზე | მისი ისტორია ტაბში (checkout-ის გარეშე) |
| `Ctrl` + დაჭერა | რამდენიმე ბრენჩის ისტორია ერთ გრაფზე |
| ორჯერ დაჭერა ბრენჩზე | Checkout; remote ბრენჩზე ლოკალურს ქმნის |
| მარჯვენა ღილაკი ბრენჩზე | Checkout, New Branch, Merge, Rebase, Fetch, Pull, Push, Rename, Delete |
| მარჯვენა ღილაკი კომიტზე | New Branch, Checkout, Cherry-Pick, Revert, Reset |
| დაჭერა კომიტზე | დეტალები და შეცვლილი ფაილები; ფაილზე დაჭერა ხსნის diff-ს |
| `F2` / `Delete` ხეში | გადარქმევა / წაშლა |

- ბრენჩების პანელის სათაურშია New Branch, Fetch და Refresh. `Ctrl+B` პანელს მალავს, ტაბის პირველი ღილაკი აბრუნებს.
- **Incoming** და **Local History** სექციებში არის Fetch, Pull, Push და Sync. გაუგზავნელ კომიტს მწვანე ისარი აქვს.
- კონფლიქტისას ზემოთ ჩნდება ზოლი Continue, Skip და Abort ღილაკებით.
- Pull მუშაობს მიმდინარის გარდა სხვა ბრენჩზეც, თუ fast-forward შესაძლებელია.
- Fetch, Pull და Push VS Code-ის Git extension-ით სრულდება, ამიტომ მისივე ავტორიზაციას იყენებს.

## პარამეტრი

`branchStudio.dateFormat`: თარიღის ფორმატი, ნაგულისხმევად `dd/MM/yyyy h:mm:ss tt`.

## დეველოპმენტი

```
npm install
npm test
npm run package
```

`F5` VS Code-ში უშვებს extension-ს ცალკე ფანჯარაში.

- `src/git.ts`: git ბრძანებები და მათი პასუხის წაკითხვა
- `src/actions.ts`: ოპერაციები და დადასტურებები
- `src/studio.ts`: საერთო მდგომარეობა, Side Bar-ის ხედი და ტაბი, განახლება, ისტორიის ჩატვირთვა
- `src/shared/graph.ts`: გრაფის ალგორითმი
- `src/webview/`: ინტერფეისი (`sidebarPage.ts`: ბრენჩები, `historyPage.ts`: კომიტები)
