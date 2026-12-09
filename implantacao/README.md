# implantacao/

Ferramentas da implantação de cliente novo (rota `POST /implantacao`). Documentação completa: `docs/implantacao/README.md`.

| Arquivo | Para quê |
|---|---|
| `criar_modelo.sh` | Cria os bancos `modelo_*` (sem dados de cliente) a partir de uma base de referência (padrão `engepad`), no servidor de teste. Recusa se algum `modelo_*` já existe. Usa `mysqldump`/`mysql` do PATH e `DB_USER`/`DB_PASSWORD` do `.env`. |
| `catalogos.txt` | Lista `banco:tabela` dos catálogos oficiais que vão com a base (estados, municípios, NCM, permissões, versões). |
| `aplicar_scripts.js` | Aplica os `scripts_banco/script_*.sql` da API na base indicada (padrão: a modelo). |
| `criar_base.js` | Cria uma base de cliente por arquivo JSON (o mesmo corpo da rota), mostrando o andamento. |
