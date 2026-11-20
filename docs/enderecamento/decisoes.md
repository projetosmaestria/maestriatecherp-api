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
