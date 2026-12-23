# Empresas: Receitas SPED, Qive e parâmetros usados pela web

Sem chamado (refatoração). Levantamento de 22/12/2026. **16 decisões aprovadas e implementadas em 22/12/2026** (no fim).

## Desktop

- **Receitas Sped Fiscal** (`_Shared/forms_cadastro/u_cadastroParamSped.pas`): 8 colunas de `principal.empresas`. Seis já estão no catálogo
  (assunto `sped_fiscal`). Faltam `SPED_SOMAR_ICMSST_AOPRODUTO` e `SPED_TRANSPORTADORA`, que o gerador da web já lê
  (`services/sped_fiscal/blocoC.js`). A tela do desktop não confere permissão. Ao abrir, ela compara o perfil B com a
  empresa logada (`Cad.QDADOS`), e não com a empresa aberta: pode mostrar e gravar C no lugar de B.
- **Qive** (`_Shared/integracoes/Qive/uFrmParametroIntegracaoQive.pas`): `principal.integracao_qive` com ativa, integração automática,
  homologação, API ID e API KEY. "Integração automática" não tem efeito: `isIntegracaoAutomaticaAtiva` não é chamada.
- **Parâmetros**: a tela Empresas não lê parâmetro para funcionar; ela é a que grava os parâmetros das outras telas.

## Banco

- `integracao_qive`: chave primária, FK da empresa com exclusão em cascata, sem unicidade por empresa (a API lê a de menor ID).
  Na base de testes não há linha gravada. As chaves ficam em texto puro, como o desktop lê.
- `empresas.SPED_*`: `enum('S','N')`, padrão N. Sem mudança de estrutura.

## Parâmetros de empresa lidos pela API e ausentes do catálogo

`TLS_FINANCEIRO` e `TLS_FINANCEIRO_TIPO` (e-mail do financeiro), `PRAZO_VENCIMENTO_SUCATA` e `GERAR_FINANCEIRO_SUCATA`,
`STATUS_PEDIDO_ORCAMENTO_PEDIDO` (Mercos e Demander), `ID_REPRESENTANTE` e `DIMOB_COD_MUNICIPIO` (Imobiliária), `MENS_TEC` (documentos da
ordem de serviço). Os da Precode, MKX, Magento 1, Correios e cartão por arquivo ficam com as respectivas integrações.

## Regra já existente a respeitar

Empresa com a Qive ativa não pode passar a Distribuição DF-e para a web (`services/fiscal/dfe/configuracao.js`): dois consumidores no mesmo
CNPJ geram o bloqueio 656. A regra no sentido contrário (ao ligar a Qive) entrou com a tela nova.

## Decisões aprovadas

1. Receitas SPED: "Somar o ICMS ST ao valor do produto" e "Empresa transportadora" em Parâmetros da empresa > Contábil: SPED Fiscal.
2. Atalho "Receitas SPED Fiscal" no Mais ações de Empresas, já nesse assunto (`parameters/<codigo>?assunto=sped_fiscal`).
3. Permissões de Empresas: 315.01 e 315.03.
4. Tela Integrações > Qive no molde da Datafrete.
5. API ID e API KEY nunca aparecem; em branco, mantêm os atuais.
6. "Integração automática" não aparece, e o valor gravado é mantido.
7. Para ligar, as duas chaves são obrigatórias.
8. "Testar conexão": uma nota recebida hoje, só leitura.
9. Não liga se a empresa busca documentos na SEFAZ pelo SAX Web (409, bloqueio 656).
10. Permissões 1014.01/.03/.06 ou, na transição, 315.01/.03.
11. Qive "refeita" na Loja; os avisos das três telas da Qive levam à tela nova.
12. Os 8 parâmetros que a web lia e só o desktop gravava. Os 2 de TLS do financeiro ficaram no cadastro da empresa, junto do
    restante do e-mail do financeiro; os outros 6, em Parâmetros da empresa.
13. Precode, MKX, Magento 1, Correios e cartão por arquivo ficam para depois.
14. Sem mudança de banco, de permissão ou de script.
15. Testes da Qive só com simulador local (`demo/qive_simulado.js`) e chaves fictícias.
16. Testes, novidade, documentação da API, wiki e artefato na mesma entrega.

## Cuidados

- `MENS_TEC` é blob em latin1 (o desktop grava e lê assim): a web grava em latin1 (`binario: true` no catálogo) e lê latin1 ou UTF-8.
- A resposta usa `chave_configurada`, e não `api_key_configurada`: `utils/credenciais.js` tira das respostas todo campo `api_key_*`.
