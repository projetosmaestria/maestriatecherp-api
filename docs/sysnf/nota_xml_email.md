# XML e e-mail da NF-e, da NFC-e e da NFS-e

Gerenciador de faturamentos (SAX desktop `VENDAS/ConsNF.pas`): baixar e recuperar o XML da nota e enviá-la por e-mail.
Código em `services/fiscal/sysnf/nota_xml.js` e `nota_email.js`; rotas em `/faturamentos/:id`, todas com a permissão 033.20 e as
regras de visibilidade do faturamento.

| Rota | O que faz |
|---|---|
| `GET /faturamentos/:id/xml` | XML guardado da nota autorizada, denegada ou cancelada (`?tipo=cancelamento`: o do cancelamento). 422 com `codigo: xml_nao_guardado` quando dá para recuperar |
| `POST /faturamentos/:id/recuperar_xml` | recupera o XML e guarda em `xml_fatur`; corpo `{ arquivo }` opcional |
| `GET /faturamentos/:id/email` | prévia do envio: destinatários sugeridos, envio anterior, anexos e o que impede |
| `POST /faturamentos/:id/email` | envia; corpo `{ para, mensagem }` |

## Qual documento a nota é

Série modelo 55: NF-e; 65: NFC-e; outra série com serviços: NFS-e. Se só o outro documento foi transmitido, a nota é ele.
O XML da NF-e e da NFC-e fica em `XML_NFE` (cancelamento em `XML_PED_CANC`); o da NFS-e, em `XML_NFSE` (`XML_NFSE_CANCELADA`).

## Recuperar o XML

O desktop monta a nota de novo pelo cadastro atual e guarda esse XML, que não é o autorizado. Aqui só entra o original:

1. o que já está no SAX, se estiver completo;
2. o arquivo anexado (NF-e e NFC-e): precisa ser desta nota, ter a assinatura íntegra e o conteúdo autorizado (mesmo protocolo ou
   mesmo `DIGEST_VALUE_NFE` da nota; sem eles, o digest que a SEFAZ devolve pelo SysNF);
3. o que o SysNF guardou na transmissão, o único caminho da NFS-e.

A NF-e só é aceita com o protocolo (`nfeProc`). A NFC-e vem do SysNF só assinada, e é aceita assim.

## E-mail

- Só a nota autorizada, de série própria, sem erro de gravação e com o XML guardado.
- Destinatário sugerido: e-mail fiscal do cliente (ou o do cadastro) ou e-mail do fornecedor; na NF-e, também o da transportadora;
  na NFC-e, primeiro o informado na venda (`dados_cliente_nfce`).
- Anexos: o XML e, com `empresas.GERAR_PDF` diferente de `N` e o documento emitido pelo SysNF, o DANFE, DANFCE ou DANFSE. PDF que falha não
  impede o envio: volta em `aviso`.
- Assunto por `param_nfe.OPCAO_TITULO_EMAIL`. Grava `DATA_ENVIO_EMAIL_NFE` ou `DATA_ENVIO_EMAIL_NFSE` e o log.
- O envio automático ao autorizar continua só no SAX desktop.

## Testes

`npx jest test/fiscal/sysnf_nota` — banco, SysNF e servidor de e-mail simulados (nada sai da máquina).
