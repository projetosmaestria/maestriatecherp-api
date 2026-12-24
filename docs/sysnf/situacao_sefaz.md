# Situação da SEFAZ (NF-e e NFC-e)

`GET /sysnf/sefaz/situacao?filial=` — mostra se a SEFAZ está recebendo a NF-e e a NFC-e de uma empresa. Só consulta: não emite, não grava
e não gera log. Corresponde a "Verificar status dos Web Services > Para emissão Normal" do desktop (`ConsNF.pas`). A contingência SCAN não migrou.

- **Permissão:** 033.20 (403). Só as empresas liberadas para o usuário (404).
- **Empresa:** sem `filial`, a primeira liberada que emite NF-e ou NFC-e pelo SysNF. Empresa sem o SysNF volta 200 com `usa_sysnf: false` e a orientação.
- **Código:** `services/fiscal/sysnf/sefaz_situacao.js`, `controllers/fiscal/sysnf_sefaz.js`.

## Resposta

`{ filial, empresa, uf, usa_sysnf, mensagem, documentos, empresas }`. Um item em `documentos` para cada documento habilitado em `SYSNF_TIPOS`:

| `situacao` | Quando |
|---|---|
| `operando` | cStat 107 |
| `paralisada` | cStat 108 (momentânea) ou 109 (sem previsão) |
| `recusada` | A SEFAZ respondeu outro cStat |
| `sem_resposta` | O SysNF não conseguiu falar com a SEFAZ (queda, internet ou certificado) |
| `nao_consultada` | A consulta não chegou à SEFAZ: token, SysNF fora do ar ou versão antiga (`codigo: sysnf_desatualizado`) |

As três primeiras ficam guardadas por 1 minuto em memória (`consultado_em` mostra a hora real), para não repetir consultas à SEFAZ.

## SysNF

`GET /api/v1/sefaz/status?uf=&cnpj=&modelo=nfe|nfce`. A NF-e e a NFC-e têm endereço e ambiente próprios. O SysNF sem o parâmetro `modelo`
responde sempre pela NFC-e; por isso a resposta só vale para a NF-e quando traz `modelo: "nfe"`. Até o SysNF ser atualizado, a NF-e aparece
como "Não consultada" e a NFC-e funciona.

## Testes

`npx jest test/fiscal/sysnf_sefaz_situacao`. No demo, `POST /_simular/configurar` do `demo/sysnf_simulado.js` aceita
`{ "sefaz": { "nfe": "108", "nfce": "sem_resposta" }, "sysnf_antigo": true, "previsao_retorno": "..." }`.
