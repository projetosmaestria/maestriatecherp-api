# Endereçamento (Endereços, Áreas e Setores de endereçamento) — decisões aprovadas em 20/11/2026

Levantamento, respostas e medição da Grupar (dp_) em `levantamento.md` (seções 5, 8 e 9). Aprovadas as 19 decisões
recomendadas:

1. Manter o modelo do SAX Web; o WMS do desktop (581–586) fica só no desktop (ninguém usa).
2. Permissões novas: 1039 Endereços (01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios e etiquetas,
   06 Vincular produtos, 07 Reposição), 1040 Áreas de endereçamento (01–05), 1041 Setores de endereçamento (01–05),
   no menu perto da 053; também no PERMISSOES.xml e no TRV do desktop.
3. Empresa derivada do setor de estoque da área (área → setor → endereço); combinação incoerente → 422.
4. Visibilidade pelas empresas liberadas (filiais.condicao) em tudo; leitura de empresa não liberada → 404.
5. Unicidade: nome do endereço por empresa (sem diferenciar maiúsculas), área por setor de estoque, setor por área,
   (endereço, produto) no vínculo. Chave única só sem repetidos (Grupar tem 2 pares de nomes: lista e não cria).
6. Exclusão bloqueada (409, tudo ou nada) por filhos, produtos ou reposição; caminho: inativar. Corrigir o uso errado
   de enderecamento.id_setor em controllers/compra/setor.js.
7. Inativos somem das buscas, da separação e do QR Code; inativar área/setor não inativa os filhos.
8. Colunas e filtro avançado nas três telas (contagens; em Endereços também produto vinculado e tem reposição).
9. Endereços com prévia e Mais ações (produtos neste endereço, vincular, pedir reposição, etiqueta, abrir área/setor);
   Áreas e Setores com "endereços desta área / deste setor".
10. Vínculo de produtos como seção do formulário do endereço, em transação, mínimo e máximo decimais; "Endereços do
    produto" em Produtos. **Endereço principal** por produto e setor de estoque (resposta 4): é o mostrado na
    separação; sem principal, o primeiro pelo nome.
11. LOCAL_PRODUTO continua preenchido pelo endereço principal, com histórico em prod_setor_historico e limite de 200
    caracteres; sem endereço no setor, mantém o texto digitado no desktop (Grupar: 10.763 preenchidos).
12. Reposição: um pedido pendente por produto e endereço, grava quem pediu e quem finalizou; só aviso (resposta 6);
    a tela antiga de requisições sai.
13. Separação no app mostra o endereço do setor/empresa do pedido; QR Code pelo código exato.
14. Etiqueta de endereço no configurador (seta só na etiqueta, resposta 5) e exportação XLSX/CSV/PDF.
15. Script script_enderecamento.sql: cria tabelas e índices, mínimo/máximo decimais, colunas da reposição, ativo 'S'
    no setor, endereço principal, empresa do endereço pela área (Grupar: 42 com 127 → 1), setor de outra área → NULL
    (3), órfãos → NULL, fim do sync({ alter: true }); também na versao_script_sax.
16. Nenhum parâmetro novo.
17. Auditoria e histórico nas três telas e no vínculo; tabelas em UserLog::CADASTROS.
18. Celular no padrão; no app, permissões e mensagens 422/409.
19. Wiki: três posts do SAX Web e saxapp-enderecamento.

Etapas: 1) banco e API; 2) telas web; 3) LOCAL_PRODUTO e separação; 4) etiquetas; 5) aplicativo; 6) wiki, demo, artefato.

## Etapa 3: LOCAL_PRODUTO e separação (regras implementadas, 20/11/2026)

Rotina única: `services/enderecamento/local_produto.js` (sempre na transação de quem grava).

- **Endereço do produto no setor de estoque**: só endereços ativos cuja área é do setor (na separação, também da empresa
  do pedido; pedido sem setor filtra só pela empresa); vale o principal, sem principal o primeiro pelo nome em ordem
  natural (A1-2 antes de A1-10). A separação do aplicativo (`GET /movimento_pro_orca/produtos-app/:pedido`) devolve esse
  endereço em `enderecamento_nome`/`enderecamento_codigo` (null sem endereço) e `enderecamento_qtd`, e ordena por ele.
- **LOCAL_PRODUTO**: recebe o nome do endereço escolhido (até 200 caracteres), em todas as linhas do produto no setor;
  linha que não existe é criada zerada com a unidade de entrada (como o desktop). Histórico em `prod_setor_historico`
  como `CadLocalProduto.pas` (SETOR_ID, PRODUTO_ID, VENDEDOR_ID, LOCAL_ANTERIOR, LOCAL_ATUAL, data e hora locais), só
  quando o texto muda.
- **Quando recalcula**: produtos incluídos, retirados ou com o principal trocado (`POST /vinculo_prod_enderecamento/sync`,
  `PUT /principal`, `DELETE /:id`) e todos os produtos do endereço renomeado, ativado ou inativado (`PUT /enderecamento/:id`).
  Mudar só mínimo/máximo ou a seta não mexe no local.
- **Sem endereço ativo no setor**: mantém o texto gravado (digitado no desktop). Exceção (aprovada em 20/11/2026): se o
  produto ficou sem endereço por causa da gravação (retirado do endereço, endereço inativado) e o texto gravado é
  exatamente o nome desse endereço (sem espaços nas pontas, sem diferenciar maiúsculas), o local fica vazio (''), com
  histórico. Texto manual diferente continua. Endereço com produtos não é excluído (409), então a exclusão não entra aqui.
- **Rota `/prod_setor`**: `POST` e `PUT` exigem a 009.42 (Altera Local do Produto; 403 com o caminho) e gravam o local
  pela rotina, com histórico. `GET /prod_setor/saldos?setor=&produtos=` devolve o saldo de cada produto no setor (0 sem
  linha, sem 404), usado pela tela de Endereços.

### Recálculo geral (uma vez, junto com a publicação)

O vínculo antigo gravava os nomes de todos os endereços unidos por " / " e a rotina nova só corrige o que é tocado
depois. Na publicação, rode na base do cliente (Grupar: `dp`), depois de backup de `prod_setor`:

```bash
node scripts/recalcular_local_produto.js dp --host=<ip> --porta=<porta>                 # simular (padrão): quantos e exemplos antes → depois
node scripts/recalcular_local_produto.js dp --host=<ip> --porta=<porta> --setor=3       # só um setor de estoque
node scripts/recalcular_local_produto.js dp --host=<ip> --porta=<porta> --gravar --usuario=<colaborador>
```

- Usa a rotina única por setor de estoque (uma transação por setor) e grava o histórico com o colaborador de `--usuario`
  (o desktop só mostra o histórico de um colaborador existente). Só produtos com endereço ativo no setor; os demais
  ficam como estão (no recálculo não há "endereço que saiu", então nenhum texto é apagado). Rodar de novo não muda nada.
- Banco: `<prefixo>_principal`/`_publico` em `--host`/`--porta` (padrão `DB_LOCAL_HOST` ou `DB_HOST` e `DB_PORT` do
  `.env`), com `DB_USER`/`DB_PASSWORD` do `.env`. `--exemplos=N` muda quantos exemplos aparecem por setor (padrão 10).
- Demo (20/11/2026): simulou 12 produtos em 3 setores (inclusive 1 linha a criar), gravou 12 com histórico e a segunda
  simulação deu 0 a corrigir; os dados do demo foram restaurados depois do teste.
