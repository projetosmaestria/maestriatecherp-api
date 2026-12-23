/* Registro fictício da prévia: a janela mostra o texto preenchido sem depender de um título gravado. */
const empresa = {
	razao_social: 'Empresa Exemplo Ltda', nome_fantasia: 'Empresa Exemplo', endereco: 'Avenida das Flores', numero: '1000', complemento: 'Sala 5', bairro: 'Centro', cep: '80000-000',
	cidade: 'Curitiba', estado: 'PR', cnpj: '00.000.000/0001-00', inscricao: '000.00000-00', telefone: '(41) 0000-0000', fax: '', email: 'contato@exemplo.com.br',
};
const cliente = {
	nome: 'Cliente Exemplo Comércio Ltda', apelido: 'Cliente Exemplo', cpf: '11.111.111/0001-11', rg: '111.11111-11', telefone_com: '(41) 1111-1111', telefone_res: '', celular: '(41) 91111-1111',
	email: 'financeiro@cliente.exemplo.com.br', contato: 'Contato Exemplo', endereco: 'Rua dos Exemplos', numero: '250', complemento: '', bairro: 'Jardim Modelo', cep: '80100-000', cidade: 'Curitiba', estado: 'PR',
};
const titulo = { valor: 1250, parcela: 1, qtde_parcelas: 2, documento: '1234/1', vencimento: '2027-02-10', data_lancamento: '2027-01-11', historico: 'Venda de produtos e serviços conforme o pedido 987.', historico_cobranca: '' };
const nota = {
	codigo_cli_for: 25, numero_nf: 1234, data_emissao: '2027-01-11', data_saida_entrada: '2027-01-11', hora_saida_entrada: '14:30:00', natureza: 'Venda de mercadoria', cfop: '5.102', ent_sai: 'S',
	forma_pgto: '30/60 dias', centro_custo: 'Comercial', quantidade: 3, especie: 'Caixa', peso_bruto: 12.5, peso_liquido: 11.8, dados1: 'Pedido 987', observacoes: 'Entregar em horário comercial.', frete: 'C',
	total_produtos: 2200, desc_prod: 100, total_servicos: 400, desc_serv: 0, total_nf: 2500, base_icms: 2100, valor_icms: 252, issqn: 20, dec_unit: 2, dec_qtde: 0, numero: '1 a 3', marca: 'Exemplo',
};
module.exports = {
	titulo, nota, cliente, empresa,
	tipo: { juros: 0.0333, multa: 2 },
	vendedor: { codigo: 7, nome: 'Vendedor Exemplo', apelido: 'Vendedor', email: 'vendas@exemplo.com.br', telefone: '(41) 0000-0001', cidade: 'Curitiba', estado: 'PR' },
	transportadora: { nome: 'Transportadora Exemplo Ltda', cpf: '22.222.222/0001-22', cidade: 'Curitiba', estado: 'PR' },
	produtos: [
		{ produto: 101, num_fabricante: '7890000000017', descricao: 'Produto de exemplo A', marca: 'Exemplo', unidade: 'UN', quantidade: 10, valor_unitario: 150, valor_desconto: 100, aliq_icms: 12, ncm: '84713012', cst: '000', cfop: '5.102' },
		{ produto: 102, num_fabricante: '7890000000024', descricao: 'Produto de exemplo B', marca: 'Exemplo', unidade: 'CX', quantidade: 2, valor_unitario: 350, valor_desconto: 0, aliq_icms: 12, ncm: '84713012', cst: '000', cfop: '5.102' },
	],
	servicos: [{ item: 1, servico: 12, aplicacao: 'Serviço de instalação', quantidade: 1, valor_unitario: 400, valor_desconto: 0 }],
	parcelas: [
		{ parcela: 1, documento: '1234/1', valor: 1250, vencimento: '2027-02-10', tipo: 'Boleto' },
		{ parcela: 2, documento: '1234/2', valor: 1250, vencimento: '2027-03-12', tipo: 'Boleto' },
	],
};
