# Etiqueta dos Correios do faturamento

Primeira entrega (24/12/2026): gerar, imprimir e gerar automaticamente a etiqueta (pré-postagem) no Gerenciador de faturamentos.
Origem no SAX desktop: `_Shared/integracoes/correio/uIntegracaoCorreioAPI.pas` e `gerarEtiquetaCorreiosAPI` (`_Shared/Funcoes.pas`).

## Onde está

| O quê | Arquivo |
|---|---|
| Regras (pendências, corpo da pré-postagem, preço, título) | `services/logistica/correios/regras.js` |
| Banco | `services/logistica/correios/dados.js` |
| Chamadas aos Correios | `services/logistica/correios/cliente_http.js` |
| Geração, impressão, lote e geração automática | `services/logistica/correios/index.js` |
| Rotas | `routes/logistica/correios_faturamento.js` (`/faturamentos/:id/correios`) e `routes/logistica/correios.js` |
| Gancho ao autorizar a nota | `gravarAutorizada` em `services/fiscal/sysnf/nfe.js` |
| Simulador e dados do demo | `demo/correios_simulado.js` (porta 3101) e `demo/dados/correios.js` |

## Decisões aprovadas

1. Item "Etiqueta dos Correios" em Mais ações, só com a integração ligada na empresa da nota (desde a segunda entrega, também com o acesso preenchido).
2. Lote de até 50 notas, num PDF só, com a lista das que ficaram de fora e o motivo.
3. PDF demorado (`PPN-288`): pede de novo a mesma etiqueta. O desktop criava outra pré-postagem.
4. Outra etiqueta só por escolha do usuário, com confirmação; a anterior fica gravada.
5. Geração automática ao autorizar a nota. Falha não desfaz a nota e avisa pelo sino.
6. Conferência antes do envio, com tudo o que falta numa lista.
7. Embalagem, medidas e peso podem ser completados na janela.
8. Contrato do cliente (`integracao_cliente_correio_api`): cotação do frete e um só título a receber por nota.
9. Declaração de conteúdo dos Correios. A DC-e fica fora: nenhuma base usa.
10. Permissão 433.20 (Sincronizar Dados Correios).
11. A configuração ficou para a segunda entrega (`02_configuracao.md`).
12. Testes no simulador. O teste real depende de um cliente com contrato.

## Comportamentos que não são óbvios

- **Sem resposta na criação**: a etiqueta pode ter sido criada nos Correios. A API responde 502 com `incerto`, não repete sozinha e, na geração automática, não grava pendência (a fila do desktop geraria outra).
- **Peso**: o informado na janela vale só para a etiqueta. O peso da nota autorizada não muda, para não divergir do XML. A embalagem é gravada em `cad_nf`.
- **Nomes**: até 50 caracteres. O desktop cortava remetente e destinatário em 12.
- **Uma linha por pré-postagem** em `codigo_rastreamento`; a mais nova vale. A substituída fica com `INTEGRACAO_CORREIOS = 'N'`, para não entrar em pré-lista nova.
- **Liberação**: sem `CORREIOS_LIBERADO=S` só endereço local responde, e a geração automática não faz nada. Ligar no servidor do cliente antes de usar.
- **Banco**: nenhuma mudança de estrutura.

## A confirmar no primeiro teste real

- O nome do parâmetro do serviço adicional na cotação (`servicosAdicionais`): o desktop montava a URL com dois `?`.
- O aceite dos nomes com 50 caracteres e do diâmetro no rolo.
