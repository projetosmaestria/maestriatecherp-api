const helper = require('../../utils/helper.util');
const malaDireta = require('../../services/mala_direta/clientes');

/*
 * Mala direta de clientes (SAX desktop: TForm_EtiqClientes, Utilitários > Etiquetas > 086 - Clientes): só a parte HTTP.
 * Regras e consultas em services/mala_direta/clientes/; o PDF sai por POST /etiquetas/gerar com a origem CLIENTE.
 *
 *   GET /mala_direta/clientes          clientes (ou sócios) dos filtros, com o endereço escolhido
 *   GET /mala_direta/clientes/opcoes   atividades, regiões/sub-regiões, redes, formas de pagamento, cidades, estados e enums
 *
 * Permissão 086.01 (Acessar), a mesma do desktop, nas duas leituras e na geração das etiquetas.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Utilitários &gt; Etiquetas &gt; 086 - Clientes';
const PERMISSAO = { codigo: '086.01', funcao: 'Acessar (086.01)', acao: 'imprimir etiquetas de clientes (mala direta)' };

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${PERMISSAO.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${PERMISSAO.funcao}</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

const decodificar = (v) => helper.verificarDecodificarPk(v);
const pk = (v) => (v ? helper.verificarCodificarPk(v) : null);

function erro(res, e, contexto) {
	if (e instanceof malaDireta.ErroMalaDireta) return res.status(e.status || 422).json({ message: e.message, ...(e.detalhes || {}) });
	console.error(`Mala direta de clientes - erro ao ${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

const enumParaTela = (mapa) => Object.entries(mapa).map(([valor, rotulo]) => ({ valor, rotulo }));

module.exports.listar = async function (req, res) {
	try {
		if (!await exigir(req, res)) return;
		const f = malaDireta.filtros(req.query, decodificar);
		const r = await malaDireta.listar(f);
		res.json({
			...r,
			// id = o que vai para POST /etiquetas/gerar (código do cliente ou, com tipo SOCIOS, do sócio)
			data: r.data.map((x) => ({ ...x, id: pk(x.id), cliente_id: pk(x.cliente), socio_id: pk(x.socio_id) })),
			filtros: { tipo: f.tipo, endereco: f.endereco, ordem: f.ordem },
		});
	} catch (e) { erro(res, e, 'listar os clientes'); }
};

module.exports.opcoes = async function (req, res) {
	try {
		if (!await exigir(req, res)) return;
		const o = await malaDireta.opcoes();
		res.json({
			...o,
			redes_grupos: o.redes_grupos.map((x) => ({ ...x, codigo: pk(x.codigo), numero: x.codigo })),
			formas_pagamento: o.formas_pagamento.map((x) => ({ ...x, codigo: pk(x.codigo), numero: x.codigo })),
			enderecos: enumParaTela(malaDireta.ENDERECOS), tipos: enumParaTela(malaDireta.TIPOS), pessoas: enumParaTela(malaDireta.PESSOAS),
			ativos: enumParaTela(malaDireta.ATIVOS), compras: enumParaTela(malaDireta.COMPRAS), ordens: enumParaTela(malaDireta.ORDENS),
			max_listagem: malaDireta.MAX_LISTAGEM,
		});
	} catch (e) { erro(res, e, 'carregar as opções da mala direta'); }
};

module.exports._internos = { PERMISSAO, CAMINHO };
