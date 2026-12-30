# Integração SysNF — NF-e e NFC-e (SAX Web)

Emissão, consulta na SEFAZ, cancelamento, carta de correção (só NF-e), DANFE/DANFCE e XML pelo SysNF (https://sysnf.com.br), a partir de
um faturamento de produtos (`cad_nf` + `mvto_produtos` + `mvto_tributos`). Código em `services/fiscal/sysnf/` (`nfe.js` com o fluxo,
`nfe_payload.js` com a montagem do corpo, ambos usados pelos dois modelos), rotas em `/sysnf/nfe/:id/...` e `/sysnf/nfce/:id/...`.
Regras de montagem copiadas do desktop (`sax/Forms And Units/VENDAS/NFe.pas`). Configuração do SysNF, token do emitente e a trava
`SYSNF_LIBERADO` são as mesmas da NFS-e (ver `nfse.md`).

## O que cada modelo usa

| | NF-e (modelo 55) | NFC-e (modelo 65) |
|---|---|---|
| Habilita em `empresas.SYSNF_TIPOS` | `nfe` | `nfce` |
| Parâmetros do documento | `param_nfe` | `param_nfe` (o desktop usa a mesma tabela; ver "Perguntas em aberto") |
| Série | série do faturamento com `series.MODELO = '55'` | série com `MODELO = '65'` |
| Número | `cad_nf.NUMERO_NF` (já definido ao faturar, `series.ULT_NF`); não há contador de RPS | idem |
| Destinatário | cliente ou fornecedor, com IE (`cad_clie.RG`) | só CPF/CNPJ e nome (consumidor identificado em `dados_cliente_nfce` ou no cliente) |
| Endpoint de emissão | `POST /api/v1/nfe/emitir` | `POST /api/v1/emitir` |
| Carta de correção | sim | não existe |

O ambiente da nota é `param_nfe.AMBIENTE` (1 produção, 2 homologação). O SysNF usa o ambiente do cadastro do emitente; a emissão só segue se
os dois forem o mesmo (409 `ambiente_divergente`). **Com 1, a emissão é em produção e gera documento fiscal real.**

## Rotas (permissão 033.20; `:id` = código do faturamento; `:tipo` = `nfe` ou `nfce`)

| Rota | O que faz |
|---|---|
| `GET /sysnf/:tipo/:id/previa` | confere o cadastro e devolve o corpo que seria enviado e os totais, sem travar nem enviar |
| `GET /sysnf/nfe/:id/espelho` | espelho para conferência: `?formato=pdf` (padrão; DANFE com a faixa "ESPELHO - SEM VALOR FISCAL", `&orientacao=paisagem`) ou `xml` (sem assinatura, sempre homologação). Não trava, não grava na nota e não fala com a SEFAZ; vale em qualquer situação. Usa `POST /api/v1/nfe/espelho` do SysNF |
| `POST /sysnf/:tipo/:id/emitir` | emite; 201 com `{ situacao: 'A', numero, serie, chave_acesso, protocolo, ambiente, xml_gravado }` |
| `POST /sysnf/:tipo/:id/consultar` | consulta a SEFAZ e atualiza o faturamento; `{ chave_acesso }` opcional (ver abaixo) |
| `POST /sysnf/:tipo/:id/cancelar` | `{ justificativa: 15 a 255 caracteres }`; só nota autorizada |
| `POST /sysnf/nfe/:id/cce` | `{ correcao: 15 a 1000 caracteres }`; 201 com a sequência e o protocolo |
| `GET /sysnf/nfe/:id/cce` · `.../cce/pdf` | cartas já enviadas e o PDF; carta pela chave, para nota fora do SAX: ver `carta_correcao.md` |
| `GET /sysnf/:tipo/:id/pdf` | DANFE (`?formato=retrato\|paisagem&canhoto=0\|1`) ou DANFCE |
| `GET /sysnf/:tipo/:id/xml` | XML autorizado (usa o de `xml_fatur.XML_NFE`; só vai ao SysNF se não houver) |

## Situação em `cad_nf.SITUACAO_NFE`

`N` não emitida · `T` emissão em andamento · `R` rejeitada · `P` pendente (sem resposta conclusiva) · `A` autorizada · `D` denegada · `C` cancelada.
Resultado em `CHAVE_NFE`, `PROTOCOLO_NFE`, `AMBIENTE_NFE`, `EMISSAO_NFE`, `ULT_MOTIVO_NFE`, `DATA_EMISSAO`; XML em `xml_fatur.XML_NFE`
(só ASCII, como o desktop); carta de correção em `*_CCE_NFE`, `XML_CARTA` e `SEQ_CARTA`.

## Como a emissão protege contra nota duplicada

1. Confere o estado: nota autorizada, com chave, cancelada, denegada, em andamento (`T`) ou pendente (`P`) não emite de novo (409).
2. Confere o cadastro (`conferirDados`: NCM, CFOP, CST/CSOSN × regime, destinatário, endereço, chave referenciada na devolução...) e que a soma
   dos pagamentos fecha com o total dos itens. Qualquer problema é 422 com a lista, **antes** de travar.
3. Confere o ambiente do emitente × `param_nfe.AMBIENTE`.
4. Trava o faturamento com `UPDATE ... SET SITUACAO_NFE = 'T' WHERE SITUACAO_NFE IN ('N','R','')`: duas emissões simultâneas nunca passam as duas.
5. Envia com `Idempotency-Key = sax-<filial>-<faturamento>-<número>` e prazo de 90 s.
6. Resultado:
   - **autorizada** (200): grava em `cad_nf` numa transação, depois busca o XML (`nfeProc`) e guarda; falha ao buscar o XML não desfaz a autorização
     (`xml_gravado: false`, o XML vem depois pelo `GET .../xml`);
   - **rejeitada pela SEFAZ** (NF-e 400): volta a `R` com o motivo; o número fica livre para nova tentativa depois de corrigir;
   - **denegada**: grava `D` com a chave; não emite de novo;
   - **dados recusados antes do envio** (422, ex.: `tributos_invalidos`): volta ao estado anterior;
   - **sem resposta conclusiva** (rede, tempo esgotado, 5xx, 202 `pendente`): fica `P` (com a chave, se veio) e **nunca é reenviada**: só `consultar` resolve;
   - **409 `numero_ja_utilizado`**: com a chave, confere na SEFAZ e conclui se estiver autorizada; sem ela, fica `P`;
   - **autorizada sem chave de acesso**: `P`, com orientação para consultar.
7. **NFC-e:** o SysNF responde "rejeitado" para qualquer falha de autorização, inclusive a de comunicação. Por isso a rejeição só libera o número
   (`R`) depois que a SEFAZ confirma que não conhece a chave (cStat 217). Se a SEFAZ diz autorizada, a nota é concluída como autorizada; se a
   consulta não for conclusiva ou não houver chave, fica `P`.

## Consultar

Atualiza o faturamento pelo que a SEFAZ responde: autorizada completa uma nota `T`/`P` (inclusive o XML), cancelada marca `C`, denegada marca `D` e
"não consta" (217) libera uma emissão que estava `T`/`P` (`R`). Faturamento que ficou sem chave (resposta perdida): na NFC-e a chave é recuperada pelo
número e série (`/api/v1/consultar`); na NF-e informe `chave_acesso` (44 dígitos), que precisa ser do CNPJ da empresa e do número da nota.

## Notas de débito e de crédito (Reforma Tributária)

O tipo vem da transação (`transacoes.TIPO_NOTA_DEBITO` / `TIPO_NOTA_CREDITO`, valores do desktop, lista em `utils/notas_debito_credito.js`):

| Coluna preenchida | `finalidade` | Campo do tipo |
|---|---|---|
| `TIPO_NOTA_DEBITO` | 6 | `tipo_nota_debito` 01 a 09 (tpNFDebito) |
| `TIPO_NOTA_CREDITO` | 5 | `tipo_nota_credito` 01 a 06 (tpNFCredito) |

- Só o débito MULTA_JUROS leva pagamentos e cobrança; os demais saem com pagamento 90, sem valor e sem cobrança.
- Todos os itens precisam do IBS/CBS calculado. Tipo gravado fora da lista e nota de débito/crédito em NFC-e são recusados (422).
- **A confirmar com o SysNF:** o guia público (`SysNF-API.md`, conferido em 22/12/2026) não documenta a finalidade 5 nem a 6,
  `tipo_nota_debito`, `tipo_nota_credito` ou `pagamentos_antecipados`. `tipo_nota_credito` segue o nome do campo do débito.
  Emita em homologação e confira `finNFe` e `tpNFCredito` no XML antes de usar em produção.

## Diferenças em relação ao desktop e limitações

- Sem IBS/CBS (reforma tributária), sem desoneração de ICMS (`vICMSDeson`/`motDesICMS`) e sem exportação/exterior: a conferência recusa antes de enviar.
- CST 60 (ST retida): usa a base e o valor gravados em `mvto_tributos`; a busca do ST retido em `recuperacao_st` não foi portada.
- `total_tributos` (vTotTrib): na venda, total do item x alíquota da Tabela IBPT (`ibpt_nota.js`), como no desktop: só a alíquota
  federal (nacional nas origens 0, 3, 4 e 5; importados nas demais), truncado em centavos. NCM fora da tabela = soma do ICMS, IPI,
  PIS, COFINS e, na NF-e, FCP. Nas demais transações, zero. O total vai nas informações complementares da NF-e conforme os
  parâmetros `IMPRIMIR_IBPT_CONSUMIDOR_FINAL` e `IMPRIMIR_IBPT_ZERADO` da empresa.
- O texto dos tributos em cada produto (`IMPRIMIR_IBPT_PESSOA`, infAdProd) não sai: o SysNF não recebe esse campo na emissão.
- `data_saida` é omitida.
- O cancelamento só marca `SITUACAO_NFE = 'C'` (e guarda o XML do evento); estorno de estoque e financeiro não faz parte desta rota.
- Inutilização de numeração (`POST /api/v1/nfe/inutilizar` e `/api/v1/nfce/inutilizar`): em Cadastros > Séries
  (`services/vendas/serie_inutilizacao.js`, permissão 037.07). O XML (`ProcInutNFe`) vem no campo `xml` da resposta do SysNF.
- XML e e-mail da nota: `nota_xml_email.md`.
- Situação da SEFAZ (no ar ou parada): `situacao_sefaz.md`.
- A NFC-e exige o CSC cadastrado no SysNF (a `param_nfce.TOKEN` da base de testes está vazia).

## Perguntas em aberto

- O desktop usa um único `param_nfe` (inclusive `AMBIENTE`) para NF-e e NFC-e; o SaxWeb seguiu isso. Se a NFC-e precisar de ambiente próprio, é
  preciso decidir onde fica (`param_nfce`).

## Testes

`npx jest test/fiscal/sysnf` — banco em memória e HTTP simulado (nada sai da máquina). `sysnf_nfe_payload.test.js` cobre a montagem do corpo
(CST/CSOSN, ST, PIS/COFINS/IPI, destinatário, pagamentos); `sysnf_nfe.test.js`, o fluxo e a parte HTTP.
