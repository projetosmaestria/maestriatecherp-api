const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const parametrosCliente = require('../../utils/parametros_cliente');

/*
 * Tela Parâmetros > Parâmetros do sistema (SAX Web): por enquanto só os parâmetros do cadastro e da listagem de
 * clientes, com o rótulo e a explicação de cada um (catálogo em utils/parametros_cliente.js).
 *
 *   GET /parametros_clientes                 valores do sistema e de cada empresa, com o catálogo
 *   PUT /parametros_clientes/sistema         grava os parâmetros do sistema   (076.01 - Parâmetros do sistema)
 *   PUT /parametros_clientes/empresa/:filial grava os parâmetros da empresa   (315.03 - Empresas > Alterar)
 *
 * Os valores ficam nas mesmas tabelas do desktop (principal.parametros e principal.empresas): mudar aqui vale
 * também no SAX desktop. Toda alteração entra no log de alterações (Parâmetros > Log de usuário).
 */

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor';
const PERMISSOES = {
	sistema: { codigo: '076.01', acao: 'alterar os parâmetros do sistema', item: '076 - Parâmetros do sistema &gt; Marcar Acessar (076.01)' },
	empresa: { codigo: '315.03', acao: 'alterar os parâmetros das empresas', item: '315 - Cadastro/parâmetros de empresas &gt; Marcar Alterar (315.03)' },
};

async function permitido(req, res, p) {
	if (req.supervisor === 'S' || await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item}</small>` });
	return false;
}

const catalogo = (cat) => Object.entries(cat).map(([chave, d]) => ({ chave, ...d, opcoes: d.opcoes || (d.tipo === 'sn' ? { S: 'Sim', N: 'Não' } : undefined) }));

/** Valor legível para o log (rótulo da opção, moeda com vírgula). */
function legivel(def, v) {
	if (def.tipo === 'sn') return { S: 'Sim', N: 'Não' }[v] || 'Não';
	if (def.tipo === 'lista') return def.opcoes[v] ?? v;
	if (def.tipo === 'moeda') return Number(v || 0).toFixed(2).replace('.', ',');
	return v === null || v === undefined ? '' : String(v);
}

/** Valida o corpo pelo catálogo; devolve { valores, problemas } só com as chaves conhecidas que vieram. */
function validar(cat, body) {
	const valores = {};
	const problemas = [];
	for (const [chave, def] of Object.entries(cat)) {
		if (body[chave] === undefined) continue;
		let v = body[chave];
		if (def.tipo === 'sn') {
			v = String(v).toUpperCase();
			if (!['S', 'N'].includes(v)) { problemas.push(`${def.rotulo}: use Sim ou Não`); continue; }
		} else if (def.tipo === 'lista') {
			v = String(v);
			if (!Object.prototype.hasOwnProperty.call(def.opcoes, v)) { problemas.push(`${def.rotulo}: opção inválida`); continue; }
		} else {
			v = Number(v === '' || v === null ? 0 : v);
			if (!Number.isFinite(v) || v < def.min || v > def.max || (def.tipo === 'numero' && !Number.isInteger(v))) { problemas.push(`${def.rotulo}: informe um valor entre ${def.min} e ${def.max}`); continue; }
			if (def.tipo === 'moeda') v = Math.round(v * 100) / 100;
		}
		valores[chave] = v;
	}
	return { valores, problemas };
}

const rotulos = (cat) => Object.fromEntries(Object.entries(cat).map(([k, d]) => [k, d.rotulo]));
const paraLog = (cat, linha) => Object.fromEntries(Object.entries(cat).map(([k, d]) => [k, legivel(d, linha[k])]));

module.exports.index = async function (req, res) {
	try {
		const [sistema, empresas, login] = await Promise.all([
			parametrosCliente.sistema(),
			consultar(`SELECT FILIAL filial, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(RAZAO_SOCIAL) razao_social, CNPJ cnpj, COALESCE(ATIVO, 'S') ativo,
				${Object.keys(parametrosCliente.EMPRESA).join(', ')} FROM empresas ORDER BY COALESCE(ATIVO, 'S') = 'N', FILIAL`),
			parametrosCliente.empresaDoLogin(),
		]);
		const normalizar = (cat, linha) => Object.fromEntries(Object.entries(cat).map(([k, d]) => {
			const v = linha[k];
			if (d.tipo === 'sn') return [k, String(v || '').toUpperCase() === 'S' ? 'S' : 'N'];
			if (d.tipo === 'lista') return [k, v === null || v === undefined ? Object.keys(d.opcoes)[0] : String(v)];
			return [k, Number(v) || 0];
		}));
		res.json({
			sistema: { campos: catalogo(parametrosCliente.SISTEMA), valores: normalizar(parametrosCliente.SISTEMA, sistema) },
			empresa: {
				campos: catalogo(parametrosCliente.EMPRESA),
				empresas: empresas.map((e) => ({
					filial: e.filial, nome: e.nome_fantasia || e.razao_social, razao_social: e.razao_social, cnpj: e.cnpj, ativo: e.ativo,
					valores: normalizar(parametrosCliente.EMPRESA, e),
				})),
				filial_login: login ? login.filial : null,
			},
		});
	} catch (erro) {
		console.error('Parâmetros de clientes:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os parâmetros agora.' });
	}
};

module.exports.gravarSistema = async function (req, res) {
	try {
		if (!(await permitido(req, res, PERMISSOES.sistema))) return;
		const cat = parametrosCliente.SISTEMA;
		const { valores, problemas } = validar(cat, req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (!Object.keys(valores).length) return res.status(422).json({ message: 'Nada a gravar.' });
		const antes = await parametrosCliente.sistema();
		await principal.query(`UPDATE parametros SET ${Object.keys(valores).map((k) => `${k} = :${k}`).join(', ')}`, { replacements: valores });
		const depois = await parametrosCliente.sistema();
		await auditoria.registrar(req, {
			tabela: 'parametros', entidade: 'Parâmetros do sistema', registroId: 1, acao: 'A', descricao: 'Parâmetros do sistema (clientes)',
			antes: paraLog(cat, antes), depois: paraLog(cat, depois), rotulos: rotulos(cat),
		});
		res.json({ ok: true });
	} catch (erro) {
		console.error('Gravar parâmetros do sistema:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os parâmetros do sistema agora.' });
	}
};

module.exports.gravarEmpresa = async function (req, res) {
	try {
		if (!(await permitido(req, res, PERMISSOES.empresa))) return;
		const filial = Number(req.params.filial) || 0;
		const cat = parametrosCliente.EMPRESA;
		const ler = async () => (await consultar(`SELECT FILIAL filial, TRIM(NOME_FANTASIA) nome, ${Object.keys(cat).join(', ')} FROM empresas WHERE FILIAL = :filial`, { filial }))[0];
		const antes = await ler();
		if (!antes) return res.status(404).json({ message: 'Empresa não encontrada.' });
		const { valores, problemas } = validar(cat, req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (!Object.keys(valores).length) return res.status(422).json({ message: 'Nada a gravar.' });
		await principal.query(`UPDATE empresas SET ${Object.keys(valores).map((k) => `${k} = :${k}`).join(', ')} WHERE FILIAL = :filial`, { replacements: { ...valores, filial } });
		await auditoria.registrar(req, {
			tabela: 'empresas', entidade: 'Empresa', registroId: filial, acao: 'A', descricao: `Parâmetros de clientes da empresa ${filial} - ${antes.nome || ''}`.trim(),
			antes: paraLog(cat, antes), depois: paraLog(cat, await ler()), rotulos: rotulos(cat),
		});
		res.json({ ok: true });
	} catch (erro) {
		console.error('Gravar parâmetros da empresa:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os parâmetros da empresa agora.' });
	}
};
