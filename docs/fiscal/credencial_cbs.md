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
| 17 | Permissão existente (1052.06, Configurar credencial da Receita); script com versão do desktop (4.4.5.6); simulador, testes, Swagger, wiki (post novo e revisão de 9806, 10385, 10458 e 10536), novidade e artefato. |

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

## Conferir em produção restrita (para a segunda entrega)

- Se a resposta do token ou o portal informam a validade da credencial.
- Status e corpo da recusa do token (credencial inválida, revogada, de outro CNPJ, de outro ambiente).
- Os itens das seções "Conferir em produção restrita" de `darf_cbs.md`, `pagamentos_cbs.md` e `painel_cbs.md`.
- Tempos reais (tEASegundos x tempo até CONCLUIDA) de cada API.
