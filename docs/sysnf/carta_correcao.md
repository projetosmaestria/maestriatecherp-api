# Carta de correção da NF-e (CC-e) pelo SysNF

Dois caminhos, com a mesma janela no Gerenciador de faturamentos:

- **pela nota** que está no SAX (`services/fiscal/sysnf/nfe.js` `corrigir`): guarda em `cad_nf.*_CCE_NFE` e `xml_fatur` (`XML_CARTA`, `SEQ_CARTA`);
- **pela chave de acesso** (`services/fiscal/sysnf/carta_correcao.js`), para a NF-e que não está no SAX. No desktop é a
  "Gerar e enviar carta avulsa" (`CadCartaCorrecao.pas`). Guarda em `principal.carta_correcao`, a mesma tabela do desktop.

## Rotas (permissão 033.20)

| Rota | O que faz |
|---|---|
| `GET /sysnf/carta_correcao/disponivel` | `{ disponivel }`: alguma empresa liberada ao usuário emite NF-e pelo SysNF; decide se a opção aparece na tela |
| `GET /sysnf/carta_correcao?chave=` | confere a chave na SEFAZ: empresa, série, número, situação e as cartas já enviadas |
| `POST /sysnf/carta_correcao` | `{ chave, correcao: 15 a 1000 caracteres }`; envia |
| `GET /sysnf/carta_correcao/pdf?chave=&sequencia=` | carta em PDF |
| `GET /sysnf/nfe/:id/cce` · `GET /sysnf/nfe/:id/cce/pdf` | histórico e PDF das cartas da nota que está no SAX |
| `POST /sysnf/nfe/:id/cce` | envia a carta da nota que está no SAX |

## Regras

- Empresa, série e número saem da chave. A chave precisa ter o dígito verificador certo, ser do modelo 55 e de empresa liberada ao usuário.
- Nota que já está no SAX: 409 `nota_no_sax` com o código dela; a carta sai pela própria nota.
- Só a nota autorizada e não cancelada na SEFAZ aceita carta. Autorizada há mais de 30 dias: só avisa que a SEFAZ pode recusar.
- A sequência vem das cartas que a SEFAZ já tem (até 20). A carta nova substitui as anteriores.
- O texto vai sem acentos e em uma linha; fora do tamanho é 422, nada é cortado.
- **Sem confirmação da SEFAZ**: 409 `sem_confirmacao`. A carta pode ter sido registrada; confira a chave de novo antes de repetir. Não é 5xx de
  propósito: para 5xx as telas dizem "tente novamente".
- O envio pela chave entra na auditoria (`carta_correcao`).

## Versão do SysNF

Precisa do `GET /api/v1/nfe/<chave>/sefaz` e do `/cce` que aceita nota emitida fora do SysNF e devolve o XML do evento. Com o SysNF anterior, a
conferência pela chave responde `sysnf_desatualizado`; a carta da nota que está no SAX continua funcionando, sem guardar o XML. **Atualize o SysNF
antes da API.** No modo simulado do SysNF a SEFAZ não tem notas: use o `demo/sysnf_simulado.js`.

Demo: `demo/dados/carta_correcao.js`. Testes: `test/fiscal/sysnf_carta_correcao.test.js`.
