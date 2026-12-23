const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const titulos = require('../../services/financeiro/titulo_tarefas');

/*
 * Promessas de pagamento do cliente (principal.promessa_cliente), a janela "Promessas do cliente" do SAX desktop
 * (uFrmPromessaCliente.pas), aberta pelo Mais ações de Clientes, Recebimentos e Cobranças. Decisões 1 a 7 de
 * docs/promessas_tarefas/01_levantamento.md.
 *
 *   GET    /cliente/:id/promessas             001.30  promessas do cliente e, para leitura, as dos títulos dele (102.06)
 *   POST   /cliente/:id/promessas             001.31  { promessa: 'AAAA-MM-DD', descricao }
 *   DELETE /cliente/:id/promessas/:promessa   001.32
 *
 * Não há alteração: exclui e inclui de novo. A promessa que vale para o cliente é a de data maior. Como nas outras
 * ações do cliente, o vendedor precisa da 001.22 para os clientes de outros vendedores.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const dataBr = (v) => String(v || '').split('-').reverse().join('/');
const dataValida = (v) => {
	const t = String(v || '').trim();
	const d = new Date(`${t}T00:00:00Z`);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t && t > '1900-01-01' && t < '2100-01-01' ? t : '';
};

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ';
const CLIENTES = 'Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro';
const PERMISSOES = {
	consultar: { codigo: '001.30', nome: 'Visualizar/Consultar Promessas', acao: 'ver as promessas de pagamento do cliente', caminho: CLIENTES },
	incluir: { codigo: '001.31', nome: 'Inserir Promessas', acao: 'incluir promessas de pagamento do cliente', caminho: CLIENTES },
	excluir: { codigo: '001.32', nome: 'Excluir Promessas', acao: 'excluir promessas de pagamento do cliente', caminho: CLIENTES },
	outros: { codigo: '001.22', nome: 'Consultar detalhes de clientes de outros vendedores', acao: 'consultar clientes de outros vendedores', caminho: CLIENTES },
	recebimentos: { codigo: '102.01', nome: 'Consultar', acao: 'consultar o contas a receber', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral' },
	cobranca: { codigo: '102.06', nome: 'Histórico de cobrança', acao: 'consultar os históricos de cobrança dos títulos', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${p.caminho} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = async (req, p) => !!(await helper.verificarPermissao(p.codigo, req.userId));
const negar = (res, p) => { res.status(403).json({ message: aviso(p), permissao: p.codigo }); return null; };

/** Confere as permissões e o acesso ao cliente; devolve { codigo, nome, apelido } ou null (resposta já enviada). */
async function clienteDaAcao(req, res, permissao) {
	if (!(await pode(req, PERMISSOES.consultar))) return negar(res, PERMISSOES.consultar);
	if (permissao && !(await pode(req, permissao))) return negar(res, permissao);
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [c] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, VENDEDOR vendedor FROM ${PUB()}.cad_clie WHERE CODIGO = :codigo`, { codigo });
	if (!c) { res.status(404).json({ message: 'Cliente não encontrado.' }); return null; }
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	if (vendedor && String(c.vendedor || 0) !== String(req.userId) && !(await pode(req, PERMISSOES.outros))) return negar(res, PERMISSOES.outros);
	return { codigo: Number(c.codigo), nome: c.nome || '', apelido: c.apelido || '' };
}

const registrar = (req, c, antes, depois) => auditoria.registrar(req, {
	tabela: 'cad_clie', entidade: 'Cliente', registroId: c.codigo, acao: 'A', antes: { promessa: antes }, depois: { promessa: depois },
	rotulos: { promessa: 'Promessa de pagamento' }, descricao: c.apelido || c.nome,
});
const paraLog = (promessa, descricao) => `${dataBr(promessa) || 'Sem data'} - ${descricao}`;

/** Promessas dos históricos de cobrança dos títulos do cliente, só as que o usuário vê no contas a receber. */
async function dosTitulos(req, cliente) {
	for (const p of [PERMISSOES.recebimentos, PERMISSOES.cobranca]) {
		if (!(await pode(req, p))) return { bloqueado: true, mensagem: aviso(p), data: [] };
	}
	const condicao = await titulos.condicaoVisiveis(req, 'R', 'cr');
	const linhas = await consultar(`SELECT h.CODIGO id, cr.CODIGO codigo, TRIM(cr.DOCUMENTO) documento, DATE_FORMAT(h.PROMESSADEPAGAMENTO, '%Y-%m-%d') promessa,
			h.historico_cobranca historico, DATE_FORMAT(h.DATA_LANCAMENTO, '%Y-%m-%d') data, TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) usuario,
			IF(IFNULL(cr.VALOR_PAGO, 0) <= 0 AND (cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01'), 1, 0) em_aberto
		FROM ${FIN()}.ct_receb cr JOIN ${FIN()}.hist_cob h ON h.CODIGO_CR = cr.CODIGO LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.COD_USUARIO
		WHERE cr.CLIENTE = :cliente AND h.PROMESSADEPAGAMENTO > '1900-01-01'${condicao ? ` AND ${condicao}` : ''}
		ORDER BY h.PROMESSADEPAGAMENTO DESC, h.CODIGO DESC LIMIT 100`, { cliente });
	return {
		bloqueado: false, mensagem: '',
		data: linhas.map((l) => ({
			id: Number(l.id), codigo: helper.verificarCodificarPk(l.codigo), documento: texto(l.documento), promessa: l.promessa, historico: texto(l.historico),
			data: l.data, usuario: l.usuario || '', em_aberto: !!Number(l.em_aberto), vencida: !!Number(l.em_aberto) && l.promessa < hoje(),
		})),
	};
}

/** GET /cliente/:id/promessas */
module.exports.index = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res);
		if (!c) return undefined;
		const [linhas, titulosDele, incluir, excluir] = await Promise.all([
			consultar(`SELECT p.ID id, DATE_FORMAT(p.PROMESSA_PAGAMENTO, '%Y-%m-%d') promessa, p.DESCRICAO descricao, DATE_FORMAT(p.DATA, '%Y-%m-%d %H:%i') data,
					TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) usuario
				FROM ${PRI()}.promessa_cliente p LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.USUARIO_ID
				WHERE p.CLIENTE_ID = :cliente ORDER BY p.PROMESSA_PAGAMENTO DESC, p.ID DESC`, { cliente: c.codigo }),
			dosTitulos(req, c.codigo), pode(req, PERMISSOES.incluir), pode(req, PERMISSOES.excluir),
		]);
		const data = linhas.map((l) => ({
			id: Number(l.id), promessa: l.promessa > '1900-01-01' ? l.promessa : null, descricao: texto(l.descricao), data: l.data, usuario: l.usuario || '',
			vencida: l.promessa > '1900-01-01' && l.promessa < hoje(),
		}));
		return res.json({
			cliente: { codigo: helper.verificarCodificarPk(c.codigo), nome: c.nome, apelido: c.apelido },
			promessa_atual: data.length ? data[0].promessa : null, data, titulos: titulosDele,
			pode_incluir: incluir, aviso_incluir: incluir ? '' : aviso(PERMISSOES.incluir),
			pode_excluir: excluir, aviso_excluir: excluir ? '' : aviso(PERMISSOES.excluir),
		});
	} catch (erro) {
		console.error('Promessas do cliente:', erro);
		return res.status(500).json({ message: 'Erro ao consultar as promessas do cliente.' });
	}
};

/** POST /cliente/:id/promessas { promessa, descricao } */
module.exports.incluir = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.incluir);
		if (!c) return undefined;
		const body = req.body || {};
		const promessa = dataValida(body.promessa);
		const descricao = String(body.descricao || '').trim();
		const erros = [];
		if (!body.promessa) erros.push('Informe a data prometida.');
		else if (!promessa) erros.push('A data prometida é inválida.');
		else if (promessa < hoje()) erros.push('A data prometida não pode ser passada.');
		if (!descricao) erros.push('Escreva a descrição da promessa.');
		else if (descricao.length > 5000) erros.push('A descrição deve ter até 5.000 caracteres.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
		// A tabela exige um colaborador do cadastro (chave estrangeira)
		const [usuario] = await consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(req.userId) || 0 });
		if (!usuario) return res.status(422).json({ message: 'Entre com o usuário de um colaborador para incluir a promessa.', erros: ['Usuário sem cadastro de colaborador'] });
		const [id] = await publico.query(`INSERT INTO ${PRI()}.promessa_cliente (CLIENTE_ID, DATA, USUARIO_ID, DESCRICAO, PROMESSA_PAGAMENTO)
			VALUES (:cliente, :agora, :usuario, :descricao, :promessa)`, {
			replacements: { cliente: c.codigo, agora: agora(), usuario: Number(usuario.codigo), descricao, promessa: `${promessa} 00:00:00` }, type: QueryTypes.INSERT,
		});
		await registrar(req, c, '', paraLog(promessa, descricao));
		return res.status(201).json({ message: 'Promessa incluída.', id });
	} catch (erro) {
		console.error('Incluir promessa do cliente:', erro);
		return res.status(500).json({ message: 'Não foi possível incluir a promessa.' });
	}
};

/** DELETE /cliente/:id/promessas/:promessa */
module.exports.excluir = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.excluir);
		if (!c) return undefined;
		const [p] = await consultar(`SELECT ID id, DATE_FORMAT(PROMESSA_PAGAMENTO, '%Y-%m-%d') promessa, DESCRICAO descricao
			FROM ${PRI()}.promessa_cliente WHERE ID = :id AND CLIENTE_ID = :cliente`, { id: Number(req.params.promessa) || 0, cliente: c.codigo });
		if (!p) return res.status(404).json({ message: 'Promessa não encontrada.' });
		await publico.query(`DELETE FROM ${PRI()}.promessa_cliente WHERE ID = :id AND CLIENTE_ID = :cliente`, { replacements: { id: Number(p.id), cliente: c.codigo }, type: QueryTypes.DELETE });
		await registrar(req, c, paraLog(p.promessa, texto(p.descricao)), '');
		return res.json({ message: 'Promessa excluída.' });
	} catch (erro) {
		console.error('Excluir promessa do cliente:', erro);
		return res.status(500).json({ message: 'Não foi possível excluir a promessa.' });
	}
};
