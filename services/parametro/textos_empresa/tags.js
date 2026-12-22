/*
 * Tags dos documentos configurados por empresa, com o rótulo do desktop e um valor de exemplo para a prévia:
 * grupos de [código, rótulo, exemplo, à direita?]. Códigos na ordem das listas do desktop.
 */
const DIREITA = true;

const pares = (inicio, linhas) => {
	const primeiro = inicio.charCodeAt(0) * 10 + Number(inicio[1]);
	return linhas.map((linha, i) => [String.fromCharCode(Math.floor((primeiro + i) / 10)) + String((primeiro + i) % 10), ...linha]);
};

const EMPRESA = {
	razao: ['Razão social', 'EMPRESA DEMONSTRAÇÃO LTDA'], fantasia: ['Nome fantasia', 'EMPRESA DEMONSTRAÇÃO'], cnpj: ['CNPJ', '00.000.000/0000-00'],
	ie: ['Inscrição estadual', '000.000.000.000'], endereco: ['Endereço', 'RUA DA EMPRESA, 100'], bairro: ['Bairro', 'CENTRO'], cep: ['CEP', '00000-000'],
	cidade: ['Cidade', 'CIDADE'], uf: ['Estado', 'UF'], telefone: ['Telefone', '(00) 0000-0000'], fax: ['Fax', '(00) 0000-0000'], email: ['E-mail', 'empresa@exemplo.com.br'],
};
const empresa = (...campos) => campos.map((c) => EMPRESA[c]);

const declaracao = [
	{ titulo: 'Cliente', tags: pares('A0', [
		['Código', '1234', DIREITA], ['Nome', 'CLIENTE DE EXEMPLO'], ['Apelido', 'CLIENTE'], ['Endereço', 'RUA DO CLIENTE, 200'], ['Bairro', 'JARDIM'],
		['CEP', '00000-000'], ['Cidade', 'CIDADE'], ['Estado', 'UF'], ['CPF/CNPJ', '000.000.000-00'], ['RG/IE', '00.000.000-0'],
		['Telefone comercial', '(00) 0000-0000'], ['Telefone residencial', '(00) 0000-0000'], ['Celular', '(00) 00000-0000'], ['E-mail', 'cliente@exemplo.com.br'],
	]) },
	{ titulo: 'Empresa', tags: pares('B4', empresa('razao', 'fantasia', 'endereco', 'bairro', 'cep', 'cidade', 'uf', 'telefone', 'fax', 'email')) },
	{ titulo: 'Outros', tags: pares('C4', [['Data de emissão', '05/03/2026'], ['Data de emissão por extenso', '5 de março de 2026.']]) },
];

const PESSOA = (nome, documento) => [
	['Nome', nome], ['CPF/CNPJ', documento], ['RG/IE', '00.000.000-0'], ['Endereço', 'RUA DE EXEMPLO, 300'], ['Bairro', 'CENTRO'], ['Cidade', 'CIDADE'],
	['Estado', 'UF'], ['CEP', '00000-000'],
];
const recibo = [
	{ titulo: 'Recibo', tags: pares('A0', [['Valor', '1.250,00', DIREITA], ['Valor por extenso', 'um mil duzentos e cinquenta reais'], ['Referente a', 'serviço de manutenção']]) },
	{ titulo: 'Quem paga (sacado)', tags: pares('A3', PESSOA('PAGADOR DE EXEMPLO', '000.000.000-00')) },
	{ titulo: 'Quem recebe (sacador)', tags: pares('B1', PESSOA('RECEBEDOR DE EXEMPLO', '00.000.000/0000-00')) },
	{ titulo: 'Empresa', tags: pares('C0', empresa('razao', 'fantasia', 'cnpj', 'ie', 'endereco', 'bairro', 'cidade', 'uf', 'cep', 'telefone', 'fax', 'email')) },
	{ titulo: 'Outros', tags: pares('D2', [['Data', '05/03/2026'], ['Data por extenso', '5 de março de 2026']]) },
];

const termo = [
	{ titulo: 'Empresa', tags: pares('A0', empresa('razao', 'fantasia', 'endereco', 'bairro', 'cep', 'cidade', 'uf', 'telefone', 'fax', 'email')) },
	{ titulo: 'Livro fiscal', tags: pares('B0', [
		['Data', '31/03/2026'], ['Data por extenso', '31 de março de 2026'], ['Modelo do livro', '1'], ['Número do livro', '12', DIREITA], ['Quantidade de folhas', '48', DIREITA],
		['Entradas/saídas (minúsculas)', 'entradas'], ['Entradas/Saídas (inicial maiúscula)', 'Entradas'], ['ENTRADAS/SAÍDAS (maiúsculas)', 'ENTRADAS'],
		['abertura/encerramento (minúsculas)', 'abertura'], ['Abertura/Encerramento (inicial maiúscula)', 'Abertura'], ['ABERTURA/ENCERRAMENTO (maiúsculas)', 'ABERTURA'],
	]) },
];

const CAMPOS_ITEM = [['Sequência', DIREITA], ['Código', DIREITA], ['Descrição'], ['Referência'], ['Vencimento', DIREITA], ['Desconto', DIREITA]];
const ITENS_EXEMPLO = [['1', '1', 'SALÁRIO', '30 DIAS', '2.500,00', ''], ['2', '15', 'HORAS EXTRAS 50%', '8 H', '136,36', ''], ['3', '90', 'INSS', '', '', '214,15']];
/** Quantidade de vencimentos/descontos com tags de posição fixa (»B7 a »H6), para formulários com linhas marcadas. */
const ITENS_FIXOS = 10;
const LETRAS_ITEM = pares('B1', CAMPOS_ITEM.map(([rotulo]) => [rotulo])).map(([codigo]) => codigo);

const holerite = [
	{ titulo: 'Funcionário', tags: [...pares('A0', [
		['Código', '25', DIREITA], ['Nome', 'FUNCIONÁRIO DE EXEMPLO'], ['Apelido', 'FUNCIONÁRIO'], ['Endereço', 'RUA DO FUNCIONÁRIO, 400'], ['Bairro', 'JARDIM'], ['CEP', '00000-000'],
		['Cidade', 'CIDADE'], ['Estado', 'UF'], ['Telefone', '(00) 0000-0000'], ['Celular', '(00) 00000-0000'], ['E-mail', 'funcionario@exemplo.com.br'],
	]), ['CD', 'Data de ativação', '02/01/2024']] },
	{ titulo: 'Vencimentos e descontos (linha repetida)', repete: '»»[ITEM]', tags: pares('B1', CAMPOS_ITEM.map(([rotulo, direita], i) => [rotulo, ITENS_EXEMPLO[0][i], direita])) },
	{ titulo: 'Holerite', tags: pares('H7', [
		['Código', '310', DIREITA], ['Data do cadastro', '05/03/2026'], ['Competência', '02/2026'], ['Salário base', '2.500,00', DIREITA], ['FGTS', '2.636,36', DIREITA],
		['FGTS do mês', '210,91', DIREITA], ['INSS', '2.636,36', DIREITA], ['Base do IRRF', '2.422,21', DIREITA], ['Faixa do IRRF', '1', DIREITA],
		['Total de vencimentos', '2.636,36', DIREITA], ['Total de descontos', '214,15', DIREITA], ['Valor líquido', '2.422,21', DIREITA],
	]) },
	{ titulo: 'Empresa', tags: [...pares('I9', empresa('razao', 'fantasia', 'endereco', 'bairro', 'cep', 'cidade', 'uf', 'cnpj', 'ie', 'telefone', 'fax', 'email')),
		['K1', 'Logomarca (endereço da imagem)', 'data:image/gif;base64,R0lGODlhAQABAAAAACw=']] },
	{ titulo: 'Vencimentos e descontos (posição fixa)', recolhido: true, tags: pares('B7', Array.from({ length: ITENS_FIXOS }).flatMap((_, n) => CAMPOS_ITEM
		.map(([rotulo, direita], i) => [`${rotulo} (${String(n + 1).padStart(2, '0')})`, (ITENS_EXEMPLO[n] || [])[i] || '', direita]))) },
	{ titulo: 'Impressora matricial', recolhido: true, tags: [['K2', 'Número de linhas da página (só no MaestriaTech desktop)', '', DIREITA]] },
];

const notificacao_tarefa = [
	{ titulo: 'Lote de tarefas', prefixo: 'A', linhas: [
		['Código', '15', DIREITA], ['Descrição', 'Implantação do cliente de exemplo'], ['Nome', 'IMPLANTAÇÃO'], ['Status', 'Em andamento'],
		['Início previsto', '05/03/2026 08:00:00'], ['Término previsto', '20/03/2026 18:00:00'], ['Data do cadastro', '01/03/2026'],
	] },
	{ titulo: 'Responsável', prefixo: 'B', linhas: [
		['Código', '3', DIREITA], ['Nome', 'RESPONSÁVEL DE EXEMPLO'], ['Apelido', 'RESPONSÁVEL'], ['CPF/CNPJ', '000.000.000-00'], ['RG/IE', '00.000.000-0'],
		['Telefone', '(00) 0000-0000'], ['Celular', '(00) 00000-0000'], ['E-mail', 'responsavel@exemplo.com.br'],
	] },
	{ titulo: 'Tipo do lote', prefixo: 'C', linhas: [['Código', '2', DIREITA], ['Descrição', 'IMPLANTAÇÃO DE SISTEMA']] },
	{ titulo: 'Colaborador envolvido (quem recebe o e-mail)', prefixo: 'D', linhas: [
		['Código', '7', DIREITA], ['Nome', 'COLABORADOR DE EXEMPLO'], ['Apelido', 'COLABORADOR'], ['CPF/CNPJ', '000.000.000-00'], ['RG/IE', '00.000.000-0'],
		['Telefone', '(00) 0000-0000'], ['Celular', '(00) 00000-0000'], ['E-mail', 'colaborador@exemplo.com.br'],
	] },
].map(({ titulo, prefixo, linhas }) => ({ titulo, tags: linhas.map((linha, i) => [`${prefixo}${String(i).padStart(2, '0')}`, ...linha]) }));

/** Grupos para a tela: [{ titulo, repete, recolhido, tags: [{ codigo, rotulo }] }]. */
const paraTela = (grupos) => grupos.map(({ titulo, repete = '', recolhido = false, tags }) => ({ titulo, repete, recolhido, tags: tags.map(([codigo, rotulo]) => ({ codigo, rotulo })) }));
const todas = (grupos) => grupos.flatMap((g) => g.tags);
const codigos = (grupos) => todas(grupos).map(([codigo]) => codigo);
const alinhadasDireita = (grupos) => new Set(todas(grupos).filter((t) => t[3]).map(([codigo]) => codigo));
const exemplos = (grupos) => Object.fromEntries(todas(grupos).map(([codigo, , exemplo]) => [codigo, exemplo || '']));

/** Valores da linha repetida (»B1 a »B6) de um vencimento/desconto: [sequência, código, descrição, referência, vencimento, desconto]. */
const valoresItem = (campos) => Object.fromEntries(LETRAS_ITEM.map((codigo, i) => [codigo, campos[i] ?? '']));
/** Valores das tags de posição fixa; as posições sem item saem em branco. */
function valoresItensFixos(itens) {
	const fixas = holerite.find((g) => g.titulo.includes('posição fixa')).tags;
	return Object.fromEntries(fixas.map(([codigo], i) => [codigo, (itens[Math.floor(i / CAMPOS_ITEM.length)] || [])[i % CAMPOS_ITEM.length] ?? '']));
}

module.exports = {
	grupos: { declaracao, recibo, termo, holerite, notificacao_tarefa },
	ITENS_EXEMPLO, ITENS_FIXOS, paraTela, codigos, alinhadasDireita, exemplos, valoresItem, valoresItensFixos, pares,
};
