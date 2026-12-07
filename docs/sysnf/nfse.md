# Integração SysNF — NFS-e (SAX Web)

Emissão, consulta, cancelamento e DANFSE da NFS-e pelo SysNF (https://sysnf.com.br), a partir de um faturamento de serviços
(`cad_nf` + `mvto_servicos`). Código em `services/fiscal/sysnf/` (`nfse.js`, `nfse_dps.js`), rotas em `/sysnf/nfse/:id/...`.
Regras de montagem copiadas do desktop (`sax/Forms And Units/VENDAS/usysnfAPI.pas`, que segue a `uNFSeX`).

## Configuração (uma vez por empresa)

| Onde | O quê |
|---|---|
| `principal.empresas.SYSNF_URL` | endereço do SysNF (`https://sysnf.com.br`); vazio = a empresa não emite pelo SysNF |
| `.env` da API: `SYSNF_TOKEN` | token da aplicação (`X-API-Key`), **só no servidor**, nunca no banco nem na tela. `EMPRESA_<PREFIXO>_SYSNF_TOKEN` sobrescreve para uma empresa que use outra aplicação do SysNF |
| `principal.empresas.SYSNF_TOKEN_EMITENTE` | token do emitente (`X-Emitente-Token`), gerado no cadastro do emitente |
| `principal.empresas.SYSNF_TIPOS` | documentos habilitados (`nfse,nfce,nfe`) |
| `principal.param_nfse` | só dados da NFS-e: `AMBIENTE` (1 produção, 2 homologação), `ULT_RPS`, modelo de descrição etc. |

Tela: SAX Web > Empresas > Parâmetros da empresa > aba "Documentos fiscais (SysNF)" (só supervisor; grava na hora, tokens e certificado nunca voltam à tela).

`PUT /sysnf/configuracao/:filial` grava; `POST /sysnf/emitentes/:filial/cadastrar` cadastra o certificado A1 e os dados do emitente
(`script_sysnf.sql` cria as colunas). O servidor só chama o SysNF real com `SYSNF_LIBERADO=S` no ambiente (sem ela, 503); endereço
local (`127.0.0.1`/`localhost`) dispensa.

**O ambiente da nota vem de `param_nfse.AMBIENTE`.** Com 1, a emissão é em produção e gera documento fiscal real.

## Rotas (permissão 033.20; o `:id` é o código do faturamento, codificado como em `/faturamentos`)

| Rota | O que faz |
|---|---|
| `GET /sysnf/nfse/:id/previa` | confere o faturamento e devolve a DPS que seria enviada, sem enviar nada nem reservar número |
| `POST /sysnf/nfse/:id/emitir` | emite; 201 com `{ situacao: 'A', numero_nfse, numero_rps, chave_acesso, ... }` |
| `POST /sysnf/nfse/:id/consultar` | consulta o provedor (por chave, número da NFS-e ou RPS) e atualiza o faturamento |
| `POST /sysnf/nfse/:id/cancelar` | `{ motivo: 1 \| 2 \| 9, justificativa: 15 a 255 caracteres }` |
| `GET /sysnf/nfse/:id/danfse?origem=local\|adn\|auto` | PDF da NFS-e |

## Como a emissão protege contra nota duplicada

1. Confere o estado: nota já autorizada, com código de verificação, cancelada, em andamento (`T`) ou pendente (`P`) não emite de novo (409).
2. Numa transação curta, trava o faturamento (`SITUACAO_NFSE = 'T'`) e reserva o RPS (`param_nfse.ULT_RPS + 1`). Duas emissões simultâneas
   nunca usam o mesmo número.
3. Envia com `Idempotency-Key = sax-<filial>-<faturamento>-<rps>`.
4. Resultado:
   - **autorizada**: grava em `cad_nf` (`NUMERO_NFSE`, `NUMERO_NF`, `NUMERO_RPS`, `COD_VERIFICACAO_NFSE` = chave de 50 dígitos ou código de
     verificação do IPM, `AMBIENTE_NFSE`, `SITUACAO_NFSE = 'A'`, `LINK_PREFEITURA`, `DATA_EMISSAO`), troca o documento dos títulos para
     `NS-<número>/<parcela>-<total>` e guarda o XML em `xml_fatur.XML_NFSE` (só ASCII, como o desktop);
   - **rejeitada / dados recusados**: volta ao estado anterior (`R` ou `N`) com o motivo em `ULT_MOTIVO_NFSE` e devolve o RPS;
   - **sem resposta conclusiva** (rede, 5xx, `pendente`): fica `P`, o RPS permanece gasto e **não se emite de novo**: só `consultar` resolve
     (a nota pode ter sido autorizada);
   - 409 `numero_ja_utilizado`: consulta o documento e conclui como autorizada, se for o caso;
   - envio bloqueado no SysNF (DPS só preparada) não conta como emitida.

`consultar` completa uma nota `T`/`P` autorizada, marca `C` se o provedor diz cancelada e libera (`R`) uma emissão pendente que o provedor rejeitou.

## Diferenças em relação ao desktop

- Sem modelo personalizado de descrição, a descrição junta a aplicação de **todos** os serviços (o desktop deixa só a do último).
- O cancelamento só marca `SITUACAO_NFSE = 'C'` (e guarda o XML do cancelamento, se vier), como o desktop; estorno financeiro/estoque do
  faturamento não faz parte desta rota.
- Nota que ficou `T`/`P` sem RPS não tem como ser consultada: resolver pelo cadastro do SysNF.

## Testes

`npx jest test/fiscal/sysnf` — banco em memória e HTTP simulado (nada sai da máquina).
