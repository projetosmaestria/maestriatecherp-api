# Configuração dos Correios

Segunda entrega (25/12/2026): a configuração da empresa e o contrato próprio do cliente, antes só no SAX desktop.
Origem: `uFrmParametrosCorreios` (cadastro da empresa) e `uFrmParametrosIntegracaoClienteCorreiosAPI` (consulta de clientes).

## Onde está

| O quê | Arquivo |
|---|---|
| Empresa: regras e banco | `services/logistica/correios/configuracao.js` |
| Empresa: rotas `/empresa/:id/integracao_correios` | `controllers/parametro/integracao_correios.js` |
| Contrato do cliente: regras e banco | `services/logistica/correios/contrato_cliente.js` |
| Contrato do cliente: rotas `/cliente/:id/correios` | `controllers/geral/cliente_correios.js` |
| "Ligada" só com o acesso preenchido | `utils/integracoes_catalogo.js` (`preenchidas`) e `dados.js` (`ativa`) |
| Telas no SAX Web | `param/integracoes/correios` e `general/clients/utils/contrato_correios.js` |

## Decisões aprovadas

1. Tela em Integrações > Correios, por empresa.
2. A etiqueta e o menu só aparecem com a integração ligada e o acesso preenchido. Em 25/12/2026, 88 de 128 bases tinham a opção marcada, e só 14 empresas tinham acesso.
3. Usuário, senha, cartão de postagem e contrato. A senha não volta para a tela e continua gravada como o desktop lê.
4. "Testar conexão" só pede o acesso, sem criar etiqueta.
5. Remetente com busca pelo CEP e cópia dos dados da empresa.
6. Transportadora ligada ao serviço, ao serviço adicional e a "declarar valor". Os serviços do contrato podem ser lidos dos Correios.
7. Embalagens por tipo e medidas, com uma só padrão.
8. Opções: pré-lista automática e informar o diâmetro.
9. Contrato do cliente em Clientes > Mais ações, com acesso, remetente e dados do título do frete.
10. Ficam só no desktop, e a API não altera: login antigo, ambiente, código administrativo, diretoria, impressoras, impressão automática, adicionais gerais e logística reversa.
11. Permissões que já existem: 1014 (.01, .03 e .06; na transição, 315.01 e 315.03) e 433.110 no contrato do cliente.
12. Testes só no simulador (`demo/correios_simulado.js`).

## Comportamentos que não são óbvios

- **Token**: mudar usuário, senha ou cartão descarta o token guardado. Sem isso a etiqueta sairia pelo acesso antigo até ele vencer.
- **Nome do campo**: a API retira das respostas toda chave com "senha" no nome. Por isso a tela recebe `acesso_configurado`.
- **Listas**: `transportadoras` e `embalagens`, quando vêm no corpo, são a lista completa. O que não mudou mantém o código.
- **Serviços do contrato**: a busca não grava nada. Os códigos viram sugestão na tela.
- **Contrato repetido**: a tabela aceita dois contratos do mesmo cliente. Vale o ativo mais antigo e, ao salvar um ativo, os outros são desativados.
- **Título do frete**: com a cobrança ligada, tipo de recebimento e plano financeiro são obrigatórios.
- **Empresa que só usa contrato de clientes**: também precisa do acesso próprio preenchido para a etiqueta aparecer.
- **Banco**: nenhuma mudança de estrutura.

## A confirmar no primeiro teste real

- O formato da lista de serviços do contrato (`GET /meucontrato/v1/...`), feito a partir do código do desktop.
