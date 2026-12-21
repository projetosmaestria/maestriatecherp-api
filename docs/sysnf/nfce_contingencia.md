# SysNF: NFC-e em contingência offline (rota nova)

Pedido do SAX (19/12/2026) para a equipe que mantém o SysNF. O SAX PDV (frente de caixa do SAX Separação) passa a emitir
NFC-e em **contingência offline (tpEmis 9)** quando a estação fica sem internet. Sem conexão, a estação monta o XML, assina com
o certificado A1 do emitente (importado na estação) e entrega o DANFCE ao consumidor. Quando a conexão volta, a API do SAX
manda esse XML ao SysNF, e o SysNF transmite à SEFAZ.

Hoje o SysNF só tem `POST /api/v1/emitir`: ele monta o XML a partir do JSON, assina e transmite, e sempre com `tpEmis 1`.
Ainda falta uma rota que receba o XML já assinado e uma que informe à estação o que ela precisa para montar o XML
sozinha.

## 1. `POST /api/v1/nfce/contingencia`: transmitir a NFC-e já assinada

Autenticação: `X-API-Key` e `X-Emitente-Token`, como a emissão. O SAX também manda `Idempotency-Key: sax-cont-<chave>`.

Corpo:

```json
{
  "empresa_cnpj": "11222333000181",
  "numero": "19",
  "serie": "1",
  "chave_acesso": "41261211222333000181650010000000199123456780",
  "xml": "<NFe xmlns=\"http://www.portalfiscal.inf.br/nfe\"><infNFe Id=\"NFe4126...\" versao=\"4.00\">...</infNFe><infNFeSupl>...</infNFeSupl><Signature>...</Signature></NFe>"
}
```

O XML é o elemento `NFe` versão 4.00, modelo 65, já assinado. Ele traz:
- `tpEmis` = 9, com `dhCont` e `xJust`;
- `infNFeSupl` com o QR Code versão 2 (CSC) e a `urlChave`;
- a `Signature` (RSA-SHA1, C14N, sobre o `infNFe`).

**Não altere nada dentro de `infNFe`, `infNFeSupl` nem `Signature`**: a assinatura deixaria de valer e o QR Code
impresso para o consumidor não corresponderia à nota. O número e a série são do ERP: a estação numera uma série
exclusiva dela, sem conexão.

### O que a rota precisa fazer

1. **Idempotência pela chave.** Se o SysNF já tem um documento com essa chave, ele devolve a situação atual sem
   transmitir de novo (o mesmo formato da resposta abaixo, com `reenvio_idempotente: true`). O SAX reenvia sempre que
   não teve resposta conclusiva.
2. **Conferir antes de transmitir.** As conferências são estas:
   - o XML segue o esquema;
   - modelo 65 e `tpEmis` 9;
   - CNPJ, número, série e chave do corpo iguais aos do XML;
   - a assinatura é válida e foi feita com o certificado do emitente;
   - o emitente tem NFC-e habilitada.

   Se algo falhar, a resposta é **422** com `erros[]` (`codigo`, `descricao`, `correcao`), e nada é transmitido.
3. **Número já usado com outra chave.** Responde **409** `numero_ja_utilizado`, com a `chave_acesso` existente. O SAX
   não troca o número: o consumidor já recebeu o documento com ele.
4. **Transmitir à SEFAZ** da UF (autorização síncrona, `indSinc` 1), com o XML como recebido, e guardar a nota como as
   outras NFC-e. Depois da autorização, consultar, consultar-sefaz, cancelar por número, PDF e XML funcionam
   normalmente.
5. **Resposta**, no mesmo formato de `/api/v1/emitir`:

| Situação | HTTP | Corpo |
|---|---|---|
| Autorizada (cStat 100) | 200 | `{ sucesso: true, situacao: "autorizada", chave_acesso, protocolo, cStat, mensagem, xml }`, com `xml` = `nfeProc` |
| Duplicidade (cStat 204, a mesma nota já autorizada) | 200 | como autorizada, com o protocolo da autorização anterior |
| Rejeitada | 200 | `{ sucesso: true, situacao: "rejeitada", chave_acesso, cStat, mensagem, erros }` |
| Denegada | 200 | `{ situacao: "denegada", ... }` |
| SEFAZ sem resposta conclusiva | 202 | `{ situacao: "pendente", chave_acesso }`; o SysNF consulta depois, e o SAX pergunta de novo pela mesma rota |

Com a 539 (duplicidade com diferença na chave), responda **409** `numero_ja_utilizado`, como no item 3.

## 2. `GET /api/v1/emitentes/{cnpj}/nfce/contingencia`: o que a estação precisa para montar o XML

Autenticação: `X-API-Key`. A API do SAX repassa a resposta à estação na carga da venda offline.

```json
{
  "sucesso": true,
  "ambiente": "homologacao",
  "tp_amb": "2",
  "uf": "PR",
  "qrcode_url": "http://www.fazenda.pr.gov.br/nfce/qrcode",
  "url_chave": "http://www.fazenda.pr.gov.br/nfce/consulta",
  "versao_qrcode": "2",
  "resp_tec": { "cnpj": "...", "contato": "...", "email": "...", "fone": "...", "id_csrt": null }
}
```

- `qrcode_url` e `url_chave` são os da UF e do ambiente do emitente (`infNFeSupl`).
- `resp_tec` é o grupo `infRespTec` que o SysNF põe nas notas dele. Na UF que exige o CSRT, informe `id_csrt` e combine
  com o SAX como a estação recebe o CSRT (o `hashCSRT` é calculado com a chave da nota).

Enquanto essa rota não existir, a API do SAX tira esses dados do XML da última NFC-e autorizada da empresa (sem o CSRT).

## 3. Como o SAX usa

- **A nota fica no SAX** com `cad_nf.EMISSAO_NFE` = 9, `DATA_HORA_CONTINGENCIA`, a chave e a situação P (pendente de
  transmissão), como o desktop. O XML assinado fica em `xml_fatur.XML_NFE`.
- **Quando transmite:** a API chama a rota logo que a venda chega da estação, quando o operador pede de novo (F12 >
  Cupons pendentes) e no agendamento a cada 5 minutos (`PDV_CONTINGENCIA_AGENDADO=S`). O prazo legal de transmissão é
  de 24 horas, e o SAX avisa quando ele está perto do fim.
- **Se a nota for rejeitada:** o SAX libera o número para uma emissão normal (`/api/v1/emitir`, `tpEmis` 1), com o
  mesmo número, depois que o cadastro for corrigido.
- **Enquanto a rota não existe:** o SysNF responde 404 "Rota não encontrada", e a nota continua guardada no SAX,
  pendente, com o aviso.

Simulador usado nos testes do SAX: `demo/sysnf_simulado.js`. Ele confere a assinatura do mesmo jeito que a SEFAZ.
