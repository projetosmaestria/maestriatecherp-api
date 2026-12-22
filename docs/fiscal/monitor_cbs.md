# Monitor interno da CBS (equipe da Xkey)

Visão da saúde da integração com a Apuração Assistida da CBS em todas as empresas atendidas pela API central, para a
equipe da Xkey, sem entrar em cada uma. Decisões aprovadas em 22/12/2026 (sem chamado, melhoria interna). Ferramenta
interna: sem post público na wiki e sem novidade.

## Decisões

| # | Decisão |
|---|---|
| 1 | Botão "Monitor da CBS" na tela do **Acesso restrito** (login), ao lado de Atualizar banco e Backup. |
| 2 | Vê quem entra no Acesso restrito (equipe da Xkey nos grupos admin, Suporte, Supervisor e Desenvolvedor, conferidos no Xkey Chamados). Sem permissão nova. Cada acesso fica no log da API (quem e quando). |
| 3 | Empresas habilitadas no Xkey Chamados e atendidas pela API central. As de servidor próprio (`url_node`) aparecem como "Servidor próprio: não monitorada". |
| 4 | Leitura na hora (abrir ou "Atualizar"): até 4 empresas por vez, 10 s por empresa, resultado guardado 10 min em memória. Sem tabela nova e sem script. Empresa que não responder: "Não foi possível ler". |
| 5 | Só dados técnicos, **sem valores nem notas**: script da CBS aplicado; busca liberada no servidor (`CBS_LIBERADO`); credencial (sem, aceita, recusada, sem resposta, testada em, validade); ambiente e produção confirmada em; busca diária; por API (créditos, débitos, pagamentos, recolhimentos): última busca concluída, dias sem busca, última falha, cota usada hoje; última validação da integração; formatos novos da Receita; semáforo do Painel da CBS (crítico, atenção ou em dia, sem valores). |
| 6 | Situação por empresa: **Ação da Xkey** (script faltando, busca desligada no servidor com credencial gravada, formato novo da Receita, erro ao ler o banco); **Ação do cliente** (sem credencial com uso, credencial recusada, validade vencendo em 15 dias, busca diária desligada, mais de 6 dias sem busca); **OK**; **Não usa** (sem credencial e sem nenhuma busca; escondida por padrão). |
| 7 | **Instabilidade da Receita**: a mesma API falhou no mesmo dia em 3 empresas ou mais, ou em 30% das monitoradas: faixa "Instabilidade da Receita na API de …". |
| 8 | Quadro dos **formatos novos da Receita** de todas as empresas: API, caminho, em quantas empresas, primeira e última vez. |
| 9 | **E-mail diário às 9h** para `MONITOR_CBS_EMAIL` (vazio = desligado), só quando houver "Ação da Xkey" ou instabilidade. Sem chamado automático. |
| 10 | Só leitura, mais "Entrar na empresa" pelo fluxo do Acesso restrito que já existe. Nenhuma ação na Receita pelo monitor. |
| 11 | Busca por nome ou CNPJ, filtro pela situação e exportação XLSX/CSV da lista. |
| 12 | Servidor próprio: consultar a API do cliente pelo mesmo endpoint fica para depois. |
| 13 | Endpoint protegido como o Atualizar banco (chave assinada de 12 h, sem JWT de empresa), tela no front, testes, Swagger, esta doc e resumo no `saxweb-ia`. Artefato: só observação no histórico. |

## Contrato da API

Tudo sob `/monitor_cbs`, no molde de `controllers/geral/atualizar_banco.js` (Acesso restrito conferido na Xkey por
`services/geral/acesso_restrito.js`; a chave assinada evita pedir a senha de novo).

| Rota | O que faz |
|---|---|
| `POST /monitor_cbs/entrar` | `{ email, senha }` do Acesso restrito → `{ chave }` (12 h). Registra o acesso no log. 401 sem acesso. |
| `GET /monitor_cbs` | Header `x-chave-monitor`. `?atualizar=1` ignora o cache. Devolve `{ gerado_em, em_cache, resumo: { acao_xkey, acao_cliente, ok, nao_usa, nao_monitorada, erro }, instabilidade: [{ api, rotulo, empresas, total }], formatos_novos: [{ api, caminho, empresas, primeira_vez, ultima_vez }], empresas: [...] }`. |
| `GET /monitor_cbs/exportar/:formato` | `xlsx` ou `csv` da lista (header `x-chave-monitor` ou `?chave=`), com os mesmos filtros (`texto`, `situacao`). |

Cada empresa: `{ cnpj, nome, prefixo, servidor_proprio, situacao (ACAO_XKEY, ACAO_CLIENTE, OK, NAO_USA, NAO_MONITORADA, ERRO), situacao_rotulo, motivos: [texto], script, liberado, raizes: [{ base, credencial (SEM, ACEITA, RECUSADA, SEM_RESPOSTA, NAO_TESTADA), testada_em, validade, ambiente, producao_confirmada_em, agendado, apis: [{ api, ultima_concluida, dias_sem_busca, ultima_falha, usadas_hoje }], validacao: { situacao, concluida_em } }], formatos_novos, semaforo: { criticos, atencao, em_dia } }`.
