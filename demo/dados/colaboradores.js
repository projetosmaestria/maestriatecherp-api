// Colaboradores fictícios do ambiente de demonstração (tabela _publico.cad_vend).
// Todos entram no SAX Web com o apelido abaixo e a senha Demo@2026.
// O código 1 é o supervisor usado nos prints; os demais não são supervisores e têm só algumas
// permissões, para os prints de "Acesso Negado".
module.exports = [
  {
    codigo: 1, nome: 'Demonstração', apelido: 'Demonstração', supervisor: 'S', funcao: 'Gerente geral',
    cpf: null, email: 'demonstracao@exemplo.com.br', celular: '(44) 99810-1001', permissoes: [],
  },
  {
    codigo: 2, nome: 'Carla Menezes Duarte', apelido: 'Carla Menezes', supervisor: 'N', funcao: 'Vendedora interna',
    email: 'carla.duarte@exemplo.com.br', celular: '(44) 99731-2208',
    // Vendas: consulta clientes e produtos, cadastra clientes; não altera nem exclui.
    // PPCP: consulta a previsão de carregamento (1028.01) sem alterar OP nem projeto (prints do "Acesso Negado" da edição)
    permissoes: ['001.01', '001.02', '009.01', '010.01', '011.01', '012.01', '1002.01', '1003.01', '1004.01', '432.01', '1028.01'],
  },
  {
    codigo: 3, nome: 'Rafael Tavares Lima', apelido: 'Rafael Tavares', supervisor: 'N', funcao: 'Comprador',
    email: 'rafael.lima@exemplo.com.br', celular: '(44) 99852-3317',
    // Compras: fornecedores e produtos completos, sem exclusão; lança nota de entrada (032.01) sem alterar os
    // tributos (033.19, print do "Acesso Negado" dos impostos digitados)
    permissoes: ['002.01', '002.02', '002.03', '009.01', '009.02', '009.03', '010.01', '010.02', '010.03', '011.01', '012.01', '300.01', '057.01', '1003.01', '032.01', '325.01'],
  },
  {
    codigo: 4, nome: 'Juliana Prado Nogueira', apelido: 'Juliana Prado', supervisor: 'N', funcao: 'Analista financeira',
    email: 'juliana.nogueira@exemplo.com.br', celular: '(44) 99674-4425',
    // Financeiro: bancos, contas movimento, plano financeiro e conciliação (sem desconciliar)
    permissoes: ['114.01', '122.01', '122.03', '064.01', '120.01', '120.02', '1005.01', '1006.01'],
  },
  {
    codigo: 5, nome: 'Marcos Antunes Ribeiro', apelido: 'Marcos Antunes', supervisor: 'N', funcao: 'Encarregado de expedição',
    email: 'marcos.ribeiro@exemplo.com.br', celular: '(44) 99915-5532',
    // Expedição: só consulta veículos, motoristas e caixas/carrinhos (e as oportunidades do CRM, sem gravar)
    permissoes: ['006.01', '1000.01', '1001.01', '007.01', '008.01', '190.01', '190.06', '191.01'],
  },
];
