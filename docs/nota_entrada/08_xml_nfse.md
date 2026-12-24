# Nota de entrada: XML da NFS-e (entrega 8)

Feito em 23/12/2026, pela decisão 8 da segunda rodada da nota de entrada, que revê a decisão 20 da primeira.

A nota de entrada importa o XML da nota de serviço do prestador: a pessoa confere o fornecedor, o serviço, os impostos retidos e o pedido de compra, e a nota é preenchida.

Não há script de banco: as colunas e tabelas são as do desktop. O aplicativo não muda.

## API

| Rota | Mudança |
|---|---|
| `POST /faturamentos/entrada/xml` | Reconhece a NFS-e pelo próprio XML e devolve `tipo: 'nfse'`. Aceita `servico`, `pedidos` e `pedido_item` |
| `POST /faturamentos` | Aceita `importacao_nfse` (`xml`, `confirmar_destinatario`) e `servicos[].tributos_xml` |

## Regras

| Assunto | Regra |
|---|---|
| Formatos | Padrão nacional e ABRASF, uma nota por arquivo. Cancelada, substituída ou sem valor é recusada |
| Transação | De entrada, de fornecedor e que aceita serviços |
| Tomador | Diferente da empresa da nota: a pessoa precisa confirmar, e a API confere de novo ao salvar |
| Nota repetida | Mesma chave ou código de verificação, ou mesmo número e emissão, do mesmo prestador e empresa: 409. Só o número igual, com outra emissão: aviso |
| Serviço do SAX | Sugerido nesta ordem: o último lançado para o fornecedor, o da empresa (`SERVICO_PADRAO_IMPORTACAO_XML`) ou o único com o item da lista. Pode ser trocado |
| ISS | Alíquota, base e valor do XML |
| PIS, COFINS e CSLL | Só quando retidos, com CST 99 e aviso. Sem retenção, vale a regra fiscal |
| IBS e CBS | Os do XML, sem somar no total |
| INSS e IRRF | Os valores retidos do XML |
| Imposto recusado | Alíquota, CST ou classificação que o SAX não aceita: vale a regra fiscal, com aviso |
| Transação sem tributos | Só o IBS e a CBS do XML entram |
| Arredondamento | O valor do XML vale no lugar do calculado só na diferença de arredondamento |
| Permissões | 032.01 para a nota. Os impostos do XML dispensam 033.19, e a emissão do XML dispensa 032.02 |
| Pedido de compra | A NFS-e tem um valor só: liga ao serviço do pedido que fecha com ele; com mais de um possível, a pessoa escolhe |
| Alteração do serviço | Mudar o valor refaz os impostos com as alíquotas do XML, e a tela avisa a diferença para a NFS-e |
| Remover XML | Mantém o serviço, sem os impostos e as retenções do XML |

## O que fica gravado

| Dado | Onde |
|---|---|
| Número | `cad_nf.NUMERO_NF` e `NUMERO_NFSE` |
| Chave (50 posições) ou código de verificação | `cad_nf.COD_VERIFICACAO_NFSE`; `CHAVE_NFE` tem 44 posições |
| Item da lista, NBS e códigos do município | `ITEM_SERVICO`, `ITEM_SERVICO_NBS`, `TRIBUTACAO_MUNICIPIO_ID` e `CODIGO_SERVICO_MUNICIPIO`, quando existem nos cadastros |
| XML | `xml_fatur.XML_NFSE`, apagado com a nota |

`SITUACAO_NFSE` fica `N`: a nota não é emitida pela empresa.

## Diferenças em relação ao desktop

- O desktop só lê o padrão nacional, não lê as retenções e não recusa nota repetida.
- Na nota só de serviços, a tela não pergunta mais se atualiza o custo médio.

## Limites

- Energia (NF3e) continua só no desktop.
- Os testes usam XML fictício. Falta conferir com NFS-e reais dos dois formatos.

## Código

- **API:** `services/compra/xml_nfse/` (`leitura.js`, `tributos.js`, `conferencia.js`, `gravacao.js`).
- **Front:** `financial/billings/utils/importar_nfse_nota.js`, o mesmo no computador e no celular.
- **Testes:** `test/compra/xml_nfse.test.js`. Os exemplos vêm de `demo/xml_nfse_exemplo.js`.
