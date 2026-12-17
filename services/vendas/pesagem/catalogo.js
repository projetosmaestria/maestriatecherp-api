const b = require('../../financeiro/baixa/banco');
const filtroAvancado = require('../../../utils/filtro_avancado');
const t = require('./tabelas');

/*
 * Colunas da grid e campos do filtro avançado da Pesagem (Balança). Os apelidos são os da consulta de consulta.js
 * (p = cad_pesagem, cl = cliente, cc = contato, pr = produto, fo = fornecedor, tr = transportadora, op = operador,
 * mo = motorista, ve = veículo, nf = nota). Todas as colunas já vêm na linha da listagem (`dado`). Mantenha COLUNAS e
 * campos() alinhados ao incluir um campo em cad_pesagem.
 */

/*
 * Tipos próprios da tela (desenhados no front): ticket, periodo (entrada e saída), veiculo (placa + motorista), carga
 * (cliente + produto), situacao (selo), peso (kg, com "manual"), peso_liquido e data_hora.
 */
const COLUNAS = {
	codigo: { rotulo: 'Ticket', grupo: 'Pesagem', tipo: 'ticket', padrao: true, fixa: true, dado: 'id', ordem: 'codigo' },
	periodo: { rotulo: 'Entrada / saída', grupo: 'Pesagem', tipo: 'periodo', padrao: true, dado: 'data_ent', ordem: 'entrada' },
	placa: { rotulo: 'Placa', grupo: 'Veículo', tipo: 'veiculo', padrao: true, dado: 'placa', ordem: 'placa' },
	carga: { rotulo: 'Cliente / produto', grupo: 'Carga', tipo: 'carga', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
	situacao: { rotulo: 'Situação', grupo: 'Pesagem', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
	nota: { rotulo: 'Nota', grupo: 'Nota', tipo: 'texto', padrao: true, dado: 'nota', ordem: 'nota' },
	peso_1: { rotulo: 'Peso entrada', grupo: 'Pesos', tipo: 'peso', padrao: true, dado: 'peso_1', ordem: 'peso_1' },
	peso_2: { rotulo: 'Peso saída', grupo: 'Pesos', tipo: 'peso', padrao: true, dado: 'peso_2', ordem: 'peso_2' },
	peso: { rotulo: 'Peso líquido', grupo: 'Pesos', tipo: 'peso_liquido', padrao: true, dado: 'peso_liquido', ordem: 'peso' },
	diferenca: { rotulo: 'Peso x nota', grupo: 'Pesos', tipo: 'diferenca', padrao: true, dado: 'diferenca', ordem: 'diferenca' },
	peso_nota: { rotulo: 'Peso da nota', grupo: 'Pesos', tipo: 'quantidade', dado: 'peso_nota', ordem: 'peso_nota' },
	tara_desconto: { rotulo: 'Tara / desconto', grupo: 'Pesos', tipo: 'quantidade', dado: 'tara_desconto', ordem: 'tara_desconto' },
	valor_ticket: { rotulo: 'Valor do ticket', grupo: 'Ticket', tipo: 'moeda', dado: 'valor_ticket', ordem: 'valor_ticket' },
	temperatura: { rotulo: 'Temperatura (°C)', grupo: 'Carga', tipo: 'quantidade', dado: 'temperatura', ordem: 'temperatura' },
	numero_nf: { rotulo: 'Nota fiscal do sistema', grupo: 'Nota', tipo: 'texto', dado: 'numero_nf', ordem: 'numero_nf' },
	entrada: { rotulo: 'Data e hora da entrada', grupo: 'Pesagem', tipo: 'data_hora', dado: 'data_ent', ordem: 'entrada' },
	saida: { rotulo: 'Data e hora da saída', grupo: 'Pesagem', tipo: 'data_hora', dado: 'data_sai', ordem: 'saida' },
	veiculo: { rotulo: 'Veículo', grupo: 'Veículo', tipo: 'texto', dado: 'veiculo_nome', ordem: false },
	cavalo: { rotulo: 'Cavalo', grupo: 'Veículo', tipo: 'texto', dado: 'placa_cavalo', ordem: 'cavalo' },
	motorista: { rotulo: 'Motorista', grupo: 'Veículo', tipo: 'texto', dado: 'motorista_nome', ordem: false },
	operador: { rotulo: 'Operador', grupo: 'Pesagem', tipo: 'texto', dado: 'operador_nome', ordem: 'operador' },
	cliente: { rotulo: 'Cliente', grupo: 'Carga', tipo: 'texto', dado: 'cliente_nome', ordem: 'cliente' },
	contato: { rotulo: 'Origem/destino', grupo: 'Carga', tipo: 'texto', dado: 'contato_nome', ordem: 'contato' },
	produto: { rotulo: 'Produto', grupo: 'Carga', tipo: 'texto', dado: 'produto_nome', ordem: 'produto' },
	fornecedor: { rotulo: 'Fornecedor', grupo: 'Carga', tipo: 'texto', dado: 'fornecedor_nome', ordem: 'fornecedor' },
	transportadora: { rotulo: 'Transportadora', grupo: 'Carga', tipo: 'texto', dado: 'transportadora_nome', ordem: 'transportadora' },
	revisao: { rotulo: 'Revisão', grupo: 'Carga', tipo: 'texto', dado: 'revisao', ordem: 'revisao' },
	traco: { rotulo: 'Traço', grupo: 'Carga', tipo: 'texto', dado: 'traco', ordem: 'traco' },
	observacao: { rotulo: 'Observação', grupo: 'Carga', tipo: 'texto', dado: 'observacao', ordem: false },
};
const colunas = () => COLUNAS;

/** Nome do motorista: o do cadastro ou o digitado na pesagem. */
const MOTORISTA = (col) => `COALESCE(NULLIF(TRIM(mo.NOME), ''), ${col('MOTORISTA_NOME')})`;

/**
 * Campos do filtro avançado. `col(nome)` devolve a coluna de cad_pesagem ou o valor padrão nos bancos que não a têm
 * (consulta.js); para validar um filtro salvo, basta a própria coluna.
 */
function campos(col = (nome) => `p.${nome}`) {
	return {
		codigo: { rotulo: 'Ticket', grupo: 'Pesagem', tipo: 'numero', sql: 'p.ID' },
		situacao: { rotulo: 'Situação', grupo: 'Pesagem', tipo: 'lista', valorTexto: true, sql: 'p.ENTRADASAIDA' },
		data_entrada: { rotulo: 'Data da entrada', grupo: 'Pesagem', tipo: 'data', sql: 'p.DATA_PESAGEM_ENT' },
		hora_entrada: { rotulo: 'Hora da entrada', grupo: 'Pesagem', tipo: 'texto', sql: 'p.HORA_PESAGEM_ENT', ajuda: 'No formato 08:30. "Começa com 08" traz as pesagens das 8 horas.' },
		data_saida: { rotulo: 'Data da saída', grupo: 'Pesagem', tipo: 'data', sql: 'p.DATA_PESAGEM_SAI' },
		hora_saida: { rotulo: 'Hora da saída', grupo: 'Pesagem', tipo: 'texto', sql: 'p.HORA_PESAGEM_SAI', ajuda: 'No formato 08:30. "Começa com 08" traz as pesagens das 8 horas.' },
		operador: { rotulo: 'Operador', grupo: 'Pesagem', tipo: 'texto', sql: 'op.NOME' },
		peso_1: { rotulo: 'Peso de entrada', grupo: 'Pesos', tipo: 'numero', unidade: 'kg', sql: 'p.PESO_1' },
		peso_2: { rotulo: 'Peso de saída', grupo: 'Pesos', tipo: 'numero', unidade: 'kg', sql: 'p.PESO_2' },
		peso: { rotulo: 'Peso líquido', grupo: 'Pesos', tipo: 'numero', unidade: 'kg', sql: "IF(p.ENTRADASAIDA = 'ENTRADA_SAIDA', ABS(p.PESO), 0)", ajuda: 'Só as finalizadas têm peso líquido.' },
		peso_nota: { rotulo: 'Peso da nota', grupo: 'Pesos', tipo: 'numero', unidade: 'kg', sql: 'p.PESO_NOTA' },
		diferenca: { rotulo: 'Peso x nota (diferença)', grupo: 'Pesos', tipo: 'numero', unidade: 'kg', sql: "IF(p.ENTRADASAIDA = 'ENTRADA_SAIDA', p.DIFERENCA_PESO, NULL)", ajuda: 'Das finalizadas: peso líquido menos o peso da nota. Negativo quando pesou menos do que a nota.' },
		tara_desconto: { rotulo: 'Tara / desconto', grupo: 'Pesos', tipo: 'numero', unidade: 'kg', sql: col('PESO_TARA_DESCONTO') },
		pesagem_manual: {
			rotulo: 'Tem peso digitado (manual)', grupo: 'Pesos', tipo: 'sn',
			sql: `IF((${col('TIPO_PESO_1')} = 'MANUAL' AND p.PESO_1 <> 0) OR (${col('TIPO_PESO_2')} = 'MANUAL' AND p.PESO_2 <> 0), 'S', 'N')`,
		},
		placa: { rotulo: 'Placa', grupo: 'Veículo', tipo: 'texto', normalizar: 'documento', sql: 'p.PLACA_VEICULO' },
		cavalo: { rotulo: 'Placa do cavalo', grupo: 'Veículo', tipo: 'texto', normalizar: 'documento', sql: 'p.PLACA_CAVALO' },
		veiculo_cadastrado: { rotulo: 'Veículo cadastrado', grupo: 'Veículo', tipo: 'sn', sql: "IF(ve.CODIGO IS NULL, 'N', 'S')" },
		motorista: { rotulo: 'Motorista', grupo: 'Veículo', tipo: 'texto', sql: MOTORISTA(col) },
		cliente: { rotulo: 'Cliente', grupo: 'Carga', tipo: 'texto', sql: 'cl.NOME' },
		contato: { rotulo: 'Origem/destino', grupo: 'Carga', tipo: 'texto', sql: "CONCAT_WS(' / ', NULLIF(TRIM(cc.IDENTIFICADOR), ''), NULLIF(TRIM(cc.NOME), ''))" },
		produto: { rotulo: 'Produto', grupo: 'Carga', tipo: 'texto', sql: 'pr.DESCRICAO' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Carga', tipo: 'texto', sql: 'fo.RAZAO_SOCIAL' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Carga', tipo: 'texto', sql: 'tr.RAZAO_SOCIAL' },
		revisao: { rotulo: 'Revisão', grupo: 'Carga', tipo: 'texto', sql: 'p.REVISAO' },
		traco: { rotulo: 'Traço', grupo: 'Carga', tipo: 'texto', sql: 'p.TRACO' },
		temperatura: { rotulo: 'Temperatura', grupo: 'Carga', tipo: 'numero', unidade: '°C', sql: 'p.TEMPERATURA' },
		observacao: { rotulo: 'Observação', grupo: 'Carga', tipo: 'texto', sql: 'p.OBSERVACAO' },
		nota: { rotulo: 'Nota', grupo: 'Nota e ticket', tipo: 'texto', sql: 'p.NOTA' },
		numero_nf: { rotulo: 'Nota fiscal do sistema', grupo: 'Nota e ticket', tipo: 'numero', sql: 'nf.NUMERO_NF' },
		valor_ticket: { rotulo: 'Valor do ticket', grupo: 'Nota e ticket', tipo: 'numero', unidade: 'R$', sql: col('VALOR_TIKET') },
	};
}

const ATALHOS = [
	{ nome: 'Em aberto há mais de 1 dia', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['ENTRADA'] }, { campo: 'data_entrada', operador: 'mais_de_dias', valor: 1 }] } },
	{ nome: 'Pesou menos do que a nota', definicao: { op: 'E', itens: [{ campo: 'peso_nota', operador: 'maior', valor: 0 }, { campo: 'diferenca', operador: 'menor', valor: 0 }] } },
	{ nome: 'Com peso digitado (manual)', definicao: { op: 'E', itens: [{ campo: 'pesagem_manual', operador: 'sim' }] } },
	{ nome: 'Com valor do ticket', definicao: { op: 'E', itens: [{ campo: 'valor_ticket', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem faz pesagens (a permissão da tela é conferida na rota). */
const permitido = async () => () => true;

/** Catálogo do filtro avançado para a tela (sem o SQL), com as opções da situação e os filtros prontos. */
function publico() {
	const situacoes = Object.entries(t.SITUACOES).map(([valor, texto]) => ({ valor, texto }));
	return {
		campos: filtroAvancado.catalogoPublico(campos()).map((c) => (c.campo === 'situacao' ? { ...c, opcoes: situacoes } : c)),
		atalhos: ATALHOS,
	};
}

/** { sql, repl } do filtro avançado da consulta (null sem filtro); 422 quando é inválido. */
function compilar(avancado, col) {
	if (!avancado) return null;
	try {
		const f = filtroAvancado.compilar(avancado, campos(col));
		return f.sql ? f : null;
	} catch (erro) {
		if (erro instanceof filtroAvancado.ErroFiltro) throw new b.ErroBaixa(422, erro.message);
		throw erro;
	}
}

module.exports = { COLUNAS, colunas, campos, permitido, publico, compilar, ATALHOS };
