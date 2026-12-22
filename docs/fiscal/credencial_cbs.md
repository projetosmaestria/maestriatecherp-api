# Credencial real e validação da integração da CBS (etapa 0)

Etapa 0 do plano da Apuração Assistida da CBS: levar a integração (créditos, débitos, DARF, pagamentos e painel), até
aqui testada só contra o simulador, à API real da Receita, primeiro na produção restrita. Decisões aprovadas em
22/12/2026 (sem chamado, melhoria interna).

## Decisões

| # | Decisão |
|---|---|
| 1 | A credencial de teste é da própria Xkey (e-CNPJ da Xkey, serviço "Gerar Credencial de Acesso", produção restrita), gerada e digitada na tela por uma pessoa da Xkey. |
| 2 | A primeira validação roda no servidor de testes (241) com `CBS_LIBERADO=S` só nele, numa base de testes com uma empresa no CNPJ da Xkey. Nada de prints com esse CNPJ. |
| 3 | **Testar credencial** em Configurar: pede só o token (não gasta a cota do dia) e mostra "Aceita pela Receita" ou o erro exato; grava a data e o resultado do último teste (aparece também no Painel da CBS). |
| 4 | **Teste ao gravar**: credencial nova é testada antes de gravar. Recusada pela Receita: não grava (422 com a mensagem). Sem resposta (Receita fora do ar, tempo esgotado ou busca desligada no servidor): grava com o aviso "não foi possível confirmar agora". |
| 5 | **Validar integração** (só supervisor, só produção restrita, credencial gravada): roteiro que pede créditos, débitos, pagamentos e recolhimentos pelas rotinas normais (situação e download incluídos) e um DARF de cada tipo (PCONT do período anterior e RAD de uma nota aguardando o fornecedor, se houver), e grava um relatório com tempos e o JSON bruto de cada resposta, sem token e sem URL assinada. O segredo nunca sai do servidor. |
| 6 | Com as respostas reais: simulador e leitores ajustados ao formato real; as respostas da produção restrita (dados fictícios da Receita) viram dados dos testes automatizados. **Segunda entrega.** |
| 7 | Fechar a seção "Conferir em produção restrita" das docs (créditos, débitos, DARF, pagamentos, painel), com o código ajustado e a resposta registrada. **Segunda entrega.** |
| 8 | Recusa x instabilidade separadas pelo status e corpo reais da recusa (hoje 400/401/403 do token contam como recusa). **Segunda entrega.** |
| 9 | Cofre: continua a credencial cifrada por raiz de CNPJ no banco do cliente (AES-256-GCM, `DFE_CHAVE_CRIPTOGRAFIA`, troca por `DFE_CHAVE_ANTERIOR`), sem cofre externo. O log registra gravação, remoção, teste, confirmação da produção e validação; o uso a cada busca não. |
| 10 | Validade da credencial: coluna `CREDENCIAL_VALIDADE` e aviso no sino 15 dias antes (uma vez por validade) a quem configura (1052.06). Preenchida só se a Receita informar a validade (a conferir na produção restrita; sem ela, nada muda). |
| 11 | Passo a passo dentro de Configurar (quem pode gerar: o contribuinte com e-CNPJ ou o contador como procurador; link do portal; onde copiar ClientId e ClientSecret; qual ambiente escolher) e post novo na wiki "SAX Web: credencial da Receita para a CBS". |
| 12 | A Xkey não gera credenciais em nome dos clientes nesta etapa: cada cliente gera a sua ou o escritório contábil gera como procurador. |
| 13 | Liberação servidor a servidor: primeiro o 241; clientes só depois da validação e a pedido (`CBS_LIBERADO`), com a tela avisando quando está desligada. |
| 14 | Trocar para **Produção** pede confirmação com o aviso: produção beta da Receita, ferramenta de conferência, não substitui a apuração nem a contestação formal. Grava quem e quando confirmou e entra no log. |
| 15 | Continua sem webhook (conferência a cada 5 minutos). Se a Receita exigir cadastro do IP de saída, o procedimento entra na doc de implantação. |
| 16 | Monitor interno da Xkey continua para depois. |
| 17 | Permissão existente (1052.06, Configurar credencial da Receita); script com versão do desktop (4.4.5.7); simulador, testes, Swagger, wiki (post novo e revisão de 9806, 10385, 10458 e 10536), novidade e artefato. |

## Contrato da API (primeira entrega)

Tudo sob `/credito_ibscbs/configuracoes/:base` (raiz do CNPJ), permissão 1052.06 e só empresas liberadas ao usuário.

| Rota | O que faz |
|---|---|
| `GET /credito_ibscbs/configuracoes` | Cada raiz ganha `teste: { resultado (ACEITA, RECUSADA ou SEM_RESPOSTA), rotulo, mensagem, em }`, `validade` (AAAA-MM-DD ou nulo), `producao_confirmada_em`, `producao_confirmada_por` e `validacao` (resumo da última: id, situacao, iniciada_em, concluida_em). |
| `POST .../testar` | Corpo opcional `{ client_id, client_secret }` (testa sem gravar); sem corpo, testa a gravada. Só pede o token. Devolve `{ resultado, rotulo, mensagem, em }` e grava o resultado quando testa a gravada. |
| `PUT .../` (gravar) | Credencial nova é testada antes: RECUSADA → 422 sem gravar; SEM_RESPOSTA → grava e devolve `aviso`. Mudar o ambiente para PRODUCAO exige `confirmar_producao: true`; sem ele, 422 com `confirmar_producao: true` e o texto do aviso em `message`. |
| `POST .../validacao` | Só supervisor (403 para os demais), só PRODUCAO_RESTRITA (422), credencial gravada (422), uma por vez por raiz (409). Cria a validação e devolve `{ id }`; o roteiro segue em segundo plano. |
| `GET .../validacao` | Última validação com os passos: `{ id, situacao, iniciada_em, concluida_em, iniciada_por, passos: [{ passo, rotulo, situacao (PENDENTE, EM_ANDAMENTO, OK, FALHOU, PULADO), inicio, fim, segundos, http, mensagem, tamanho }] }`. |
| `GET .../validacao/:id/relatorio` | Relatório para baixar (JSON com os passos e as respostas brutas, sem token e sem URL assinada). |

Situações da validação: `EM_ANDAMENTO`, `CONCLUIDA`, `COM_FALHAS`.

### Como ficou na primeira entrega (detalhes do contrato)

- Código em `services/fiscal/credencial_cbs/` (teste, gravação, validação, validade, tela); rotas e permissão no controller
  dos créditos. Script `scripts_banco/script_credencial_cbs.sql` (versão do desktop 4.4.5.7). Sem o script, as rotas novas
  respondem 409 com `sem_script: true` e a gravação da configuração segue como antes (sem o teste ao gravar e sem a
  confirmação da produção).
- `POST .../testar` responde 200 nos três resultados e acrescenta `gravada` (true quando testou a gravada) e `message`.
  Erro HTTP só para permissão (403), empresa não liberada (404), `sem_script` (409) e entrada inválida (422: só um dos dois
  campos, ou sem credencial gravada).
- `PUT` e `DELETE .../credencial` devolvem a raiz no formato do GET, com `aviso` no topo (nulo sem aviso). Recusada ao
  gravar: 422 com `teste` no corpo. Voltar para a produção restrita limpa a confirmação da produção; remover a credencial
  limpa o último teste e a validade.
- `POST .../validacao` também responde 409 com `desligado: true` quando a busca está desligada no servidor
  (`CBS_LIBERADO`) e 409 com `validacao` (o número) quando já há uma em andamento. Não usa permissão: supervisor ou acesso
  restrito.
- Ordem dos passos: `token`; as quatro buscas juntas; os dois DARFs só depois das quatro buscas (o saldo do período e as
  notas vêm delas). PCONT sem saldo devedor no período anterior e RAD sem nota "Aguardando o fornecedor" (mínimo
  R$ 10,00) ficam `PULADO` com o motivo; DARF já valendo para o mesmo período ou nota é substituído (só na produção
  restrita, DARF de teste). Token recusado: os demais passos ficam `PULADO`.
- Andamento: laço do próprio processo a cada 15 s; se o processo parar, a conferência de 5 em 5 minutos das rotinas da
  CBS ou a abertura da validação na tela retomam. Passo sem conclusão em 6 horas falha por tempo.
- `GET .../validacao` sem nenhuma: `{ id: null, situacao: null, passos: [] }`. Cada passo também traz `situacao_rotulo` e
  `estimado_segundos` (o `tEASegundos` da Receita, também na mensagem).
- `GET .../validacao/:id/relatorio` manda `Content-Disposition: attachment; filename="validacao-cbs-<raiz>-<id>.json"`
  (exposto no CORS). As respostas guardadas já saem sem `access_token`, `client_secret`, `client_id`, `urlAssinada` e
  sem nenhum endereço (`[endereço omitido]`, inclusive o link do PDF do DARF, que leva assinatura).
- Tabela `cbs_validacao_passo` com duas colunas além das previstas: `ESTIMADO_SEGUNDOS` e `REGISTRO_ID` (busca ou DARF
  criado pelo passo).
- Painel da CBS: `buscas.credencial` ganha `testada_em`, `teste_resultado` e `teste` (`{ resultado, rotulo, mensagem, em }`),
  sem mudar o semáforo.
- Validade: lida do `client_secret_expires_at` da resposta do token, se vier (a documentação da Receita não traz; ponto
  isolado em `cliente.validadeDaCredencial`). Aviso no sino às 08:00 (rotinas da CBS, `credencial_validade`).
- Simulador: modo `token_fora` (o `/token` responde 503) para o "Sem resposta".

## Conferir em produção restrita (para a segunda entrega)

- Se a resposta do token ou o portal informam a validade da credencial.
- Status e corpo da recusa do token (credencial inválida, revogada, de outro CNPJ, de outro ambiente).
- Os itens das seções "Conferir em produção restrita" de `darf_cbs.md`, `pagamentos_cbs.md` e `painel_cbs.md`.
- Tempos reais (tEASegundos x tempo até CONCLUIDA) de cada API.

## Segunda entrega: decisões (aprovadas em 22/12/2026)

Sem chamado, melhoria interna. A entrega tem duas partes: a **parte A** não depende das respostas reais e sai já; a
**parte B** sai com o relatório real da "Validar integração" rodada no 241 com a credencial da Xkey.

| # | Decisão | Parte |
|---|---|---|
| 1 | Começa com o relatório real (CONCLUIDA ou COM_FALHAS) rodado no 241. Token recusado: primeiro conferir a credencial no portal, sem mexer em código. | B |
| 2 | O relatório bruto fica no 241 e não entra no git (traz CNPJ e chaves da Xkey). Dele saem **amostras anonimizadas** em `test/fixtures/receita_cbs/<api>/` (CNPJ trocado pelo fictício do demo, chaves, nomes e números de DARF trocados; estrutura, tipos e formatos mantidos), pela ferramenta `scripts/cbs/amostras_do_relatorio.js`. | A (ferramenta), B (amostras) |
| 3 | Leitores: campo a mais é ignorado e vai para "formatos novos"; campo com nome ou formato diferente da documentação é aceito nos dois jeitos enquanto a API da Receita estiver em beta; campo esperado ausente só é erro se a regra depender dele (senão segue vazio, com aviso no log). | B |
| 4 | Simulador no formato real (a partir das amostras), mantendo os modos de falha (`token_fora`, recusa, erro de busca). | B |
| 5 | Teste de contrato de cada leitor (créditos, débitos, pagamentos, recolhimentos, DARF, token) contra a amostra real. | B |
| 6 | Recusa x instabilidade num lugar só (`credito_ibscbs/recusa_token.js`): RECUSADA só para status e corpo confirmados de credencial inválida; 5xx, 429, tempo esgotado e página HTML de gateway são SEM_RESPOSTA; 4xx com corpo desconhecido é SEM_RESPOSTA com a mensagem da Receita e entra em "formatos novos" (API `token`). Vale para Testar, teste ao gravar, buscas, painel e monitor. Até o relatório real, a lista de recusas confirmadas traz só os códigos padrão do OAuth2 (`invalid_client`, `unauthorized_client`, `invalid_grant`), marcados como provisórios. | A (estrutura), B (códigos reais) |
| 7 | Casos de recusa testados só na produção restrita: ClientSecret errado, ClientId inexistente e credencial revogada no portal. "Outro CNPJ" e "outro ambiente" ficam como não confirmados. | B |
| 8 | Validade: com `client_secret_expires_at`, confirma e mantém o aviso. Sem ele, mas com a validade no portal: campo opcional "Validade da credencial" em Configurar (mesma coluna, mais a origem `RECEITA`/`INFORMADA`, com script e versão do desktop). Sem validade nem no portal: a menção sai da tela e da wiki. | B |
| 9 | Roteiro complementar à mão no 241 (abaixo), com as respostas registradas nas docs. | B |
| 10 | O que a produção restrita não responde passa para "Conferir no piloto em produção" (abaixo); o SAX mantém o comportamento defensivo de hoje. | A |
| 11 | Esperas: a próxima consulta da situação de um pedido à Receita respeita o `tEASegundos` informado, com mínimo de 30 s; a estimativa mostrada passa a vir da média real dos passos concluídos (sem histórico, o `tEASegundos`); o limite de 6 h só muda se o real chegar perto dele. | A (regra), B (calibragem) |
| 12 | Rótulos das origens dos débitos conferidos com os nomes reais (troca o texto, nunca o código gravado). | B |
| 13 | Lista de campos conhecidos atualizada com o que a Receita já manda, para o painel e o monitor não acusarem formato novo falso. | B |
| 14 | Validação na **Produção (somente leitura)**: token e as quatro buscas, sem DARF (lá seria um DARF de verdade); só pelo Acesso restrito (equipe da Xkey) e só depois de uma validação CONCLUIDA na produção restrita da mesma raiz. | A |
| 15 | Liberação para clientes: validação sem falhas no 241, segunda entrega na master e a leitura em produção da Xkey sem erro; depois, um cliente piloto (escolhido pela Xkey) liberado por `CBS_LIBERADO` e acompanhado pelo Monitor da CBS por 2 semanas; os demais só a pedido. | A (critério) |
| 16 | Entrega no padrão: testes, Swagger se o contrato mudar, docs com cada "Conferir" fechado, revisão dos posts da wiki cujo comportamento mudar, novidade só para o que o cliente vê (campo da validade informada), observação no artefato, sem permissão nova. | A e B |

### Roteiro complementar no 241 (decisão 9)

- Pedir um segundo DARF PCONT do mesmo período e um RAD da mesma nota direto na Receita (sem o "Gerar de novo" do SAX) e
  registrar a resposta.
- Abrir o `linkDarfPDF` do DARF gerado na validação depois de 24 h e de 48 h.
- Procurar o número do DARF no retorno da geração e nas posições 20 a 36 do código de barras.
- Recusas (decisão 7): ClientSecret com um caractere trocado, ClientId inexistente e credencial revogada no portal (depois
  gravar a nova).

### Conferir no piloto em produção (decisão 10)

A produção restrita não tem pagamento de verdade; ficam para o primeiro cliente em produção:

- quanto tempo depois da arrecadação o pagamento aparece na API;
- quando o crédito da nota do adquirente é liberado depois do pagamento;
- vencimento, multa e juros do DARF de período vencido;
- `niAdquirente` no RAD pago pelo cliente sobre a nossa nota;
- PCONT com mais de um `pa`.

Até lá o SAX barra DARF repetido (exige "Gerar de novo"), guarda o PDF, mostra o que a Receita mandar e liga o pagamento
por comparação quando o número não bate.

### Liberação para clientes (decisão 15)

1. Validação sem falhas na produção restrita do 241 (credencial da Xkey).
2. Segunda entrega (partes A e B) na master e no 241.
3. "Validar integração" em Produção (somente leitura) com a credencial de produção da Xkey, sem erro.
4. Um cliente piloto escolhido pela Xkey: `CBS_LIBERADO=S` só no servidor dele, acompanhado pelo Monitor da CBS por 2
   semanas.
5. Demais clientes a pedido, servidor a servidor.
