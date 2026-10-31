const { PRODUCAO, contar, qtd, ativoSql, filtroAtivo, tem } = require('./util');
const producao = require('../../../databases/sq_producao');

/*
 * PPCP > Cadastros > Motivos de perda (motivo_perda). Regras do desktop (CadMotivoPerda.pas): descrição obrigatória
 * e sem repetir. Em uso (não exclui): perdas apontadas na produção (apon_perda.MOTIVO).
 * O painel de operações lista os motivos por GET /motivo_perda?limit=-1 (resposta { total, data }).
 */

// Bases antigas podem não ter a tabela: criada na primeira consulta de cada empresa (como o controller anterior)
async function garantirTabela() {
	try {
		await producao.query('CREATE TABLE IF NOT EXISTS motivo_perda (CODIGO INT AUTO_INCREMENT PRIMARY KEY, DESCRICAO VARCHAR(255) NOT NULL DEFAULT \'\')');
	} catch (erro) {
		console.error('[MOTIVO_PERDA] Erro ao verificar/criar a tabela:', erro.message);
	}
}
require('../../../databases/fachada').aoAbrirEmpresa(garantirTabela);

const QTD_PERDAS = () => qtd(`${PRODUCAO}.apon_perda a`, 'a.MOTIVO = mp.CODIGO');

module.exports = {
	chave: 'motivos_perda',
	tela: 'ppcp_motivos_perda',
	item: '1008',
	tabela: 'motivo_perda',
	alias: 'mp',
	colunasOpcionais: [['motivo_perda', 'ATIVO']],
	nome: { singular: 'motivo de perda', plural: 'motivos de perda', artigo: 'o' },
	semUso: 'desmarque-o e exclua os demais, ou inative o cadastro (o motivo continua nas perdas já apontadas)',

	select: () => `mp.CODIGO codigo, mp.DESCRICAO descricao, ${QTD_PERDAS()} qtd_perdas, ${ativoSql('mp', 'motivo_perda')} ativo`,
	busca: { textos: ['mp.DESCRICAO'], codigos: ['mp.CODIGO'] },
	filtros: {
		ativo: filtroAtivo('mp', 'motivo_perda'),
	},
	ordenacoes: { ativo: 'ativo', codigo: 'mp.CODIGO', descricao: 'mp.DESCRICAO', qtd_perdas: 'qtd_perdas' },
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'mp.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('mp', 'motivo_perda') }; },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'mp.DESCRICAO' },
		get qtd_perdas() { return { rotulo: 'Perdas apontadas com o motivo', grupo: 'Uso', tipo: 'numero', sql: QTD_PERDAS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Motivo de perda', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		qtd_perdas: { rotulo: 'Perdas apontadas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_perdas', ordem: 'qtd_perdas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Sem perdas apontadas', definicao: { op: 'E', itens: [{ campo: 'qtd_perdas', operador: 'igual', valor: 0 }] } },
	],

	async montar(body, { v }) {
		return { dados: { DESCRICAO: v.texto('descricao', 'a descrição', { max: 255, obrigatorio: true }) } };
	},
	unico: { coluna: 'DESCRICAO', mensagem: 'Já existe um motivo de perda com esta descrição' },

	usos: () => [
		{ nome: 'perda(s) apontada(s) na produção', sql: contar(`${PRODUCAO}.apon_perda`, 'MOTIVO = :codigo') },
	],
	rotulos: { ativo: 'Situação', descricao: 'Descrição' },
	paraLog: (r) => ({ ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo', descricao: r.descricao }),
	descricao: (r) => r.descricao,
};
