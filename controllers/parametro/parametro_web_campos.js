const ParametroCampos = require('../../models/parametro/parametro_web_campos');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const EmpresaService = require('../../services/parametro/empresa');

/*
 * Campos dos pedidos do SAX Web por empresa (Parâmetros da empresa > SAX Web).
 * Sem linha gravada vale o padrão (GET /empresa/:id devolve as linhas padrão com id "padrao-<empresa>-<modulo>-<campo>");
 * a linha é criada só quando alguém grava. Gravar exige Empresas > Alterar (315.03).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 315 - Cadastro/parâmetros de empresas';
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Parâmetros > Colaboradores > Liberação de filial).';

module.exports.index = async function (req, res) {
	try {
		const where = {};
		if (req.query.id_empresa) where.id_empresa = req.query.id_empresa;
		if (req.query.modulo) where.modulo = req.query.modulo;
		if (req.query.campo) where.campo = req.query.campo;
		if (req.query.ativo) where.ativo = req.query.ativo;
		const permitidas = await EmpresaService.codigosPermitidos(req);
		let data = await ParametroCampos.findAll({ where });
		if (permitidas !== null) data = data.filter((c) => permitidas.includes(Number(c.id_empresa)));
		res.json({ total: data.length, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao consultar os campos.' });
	}
};

module.exports.update = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao('315.03', req.userId))) {
			return res.status(403).json({ message: `Você não tem permissão para alterar os parâmetros das empresas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Alterar (315.03)</small>` });
		}
		const ativo = req.body.ativo === 'S' ? 'S' : 'N';
		const padrao = EmpresaService.lerIdPadrao(req.body.id);
		let campo = padrao ? await ParametroCampos.findOne({ where: padrao }) : await ParametroCampos.findOne({ where: { id: Number(req.body.id) || 0 } });
		const empresa = campo ? Number(campo.id_empresa) : padrao ? padrao.id_empresa : 0;
		if (!campo && !padrao) return res.status(404).json({ message: 'Campo não encontrado.' });
		if (!(await EmpresaService.liberada(req, empresa))) return res.status(404).json({ message: NAO_LIBERADA });
		let antes = campo ? campo.ativo : null;
		if (campo) {
			campo.ativo = ativo;
			await campo.save();
		} else {
			const def = EmpresaService.CAMPOS_PADRAO.find(([c]) => c === padrao.campo);
			if (!def || padrao.modulo !== 'sales') return res.status(404).json({ message: 'Campo não encontrado.' });
			antes = def[2];
			campo = await ParametroCampos.create({ ...padrao, descricao: def[1], ativo });
		}
		await auditoria.registrar(req, {
			tabela: 'empresas', entidade: 'Empresa', registroId: empresa, acao: 'A', descricao: `campos do SAX Web da empresa ${empresa}`,
			rotulos: { [campo.campo]: `Campo dos pedidos: ${campo.descricao}` }, antes: { [campo.campo]: antes ?? '' }, depois: { [campo.campo]: ativo },
		});
		res.json(campo);
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao gravar o campo.' });
	}
};
