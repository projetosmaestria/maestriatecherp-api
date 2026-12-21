const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const tipoVeiculo = require('../../services/geral/tipo_veiculo');

/*
 * Seção "Capacidade por tipo de veículo" do cadastro de produtos (chamado 51693): quantas unidades do produto cabem numa
 * viagem de cada tipo de veículo (ex.: Carreta LS 140, Truck 76). É a base da sugestão de veículos e viagens da
 * previsão de viagem do orçamento. Mesma tabela do SAX desktop (CadProdutos.pas): principal.carga_produto_tipoveiculo
 * (PRODUTO_ID, TIPO_VEICULO_ID, QUANTIDADE decimal(16,7), único por produto e tipo, chaves com cascade), criada pela
 * atualização do desktop — sem ela a seção não aparece.
 * Visível quando o banco tem a tabela e o parâmetro do sistema "Previsão de viagens" (parametros.PREVISAO_VIAGENS) é S.
 * Ver: 009.01; gravar: 009.03 (Alterar). Grava na hora (como as outras seções vindas do desktop), com o log no produto.
 *
 *   GET /produto/cargas/disponivel   { disponivel, tabela, parametro, tipos (ativos) } — para o cadastro novo
 *   GET /produto/:id/cargas          { disponivel, itens: [{ tipo_veiculo_id, descricao, ativo, valor_km, quantidade }], tipos, pode_alterar, aviso }
 *   PUT /produto/:id/cargas          { cargas: [{ tipo_veiculo_id, quantidade }] } — substitui a lista
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });

const MAX_QUANTIDADE = 999999999; // DECIMAL(16,7)
const CAD = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERM = {
	consultar: { codigo: '009.01', nome: 'Consultar - Acesso pelo Menu', acao: 'consultar o cadastro de produtos' },
	alterar: { codigo: '009.03', nome: 'Alterar', acao: 'alterar a capacidade por tipo de veículo dos produtos' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAD} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);
const SEM_TABELA = 'Este banco ainda não tem a capacidade por tipo de veículo. Atualize o MaestriaTech desktop e abra o produto de novo.';

function numero(v) {
	if (v === null || v === undefined || v === '') return NaN;
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = String(v).trim();
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}
const qtd = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 7 });

/** O banco tem a tabela e o parâmetro está ligado? { disponivel, tabela, parametro } */
async function disponibilidade() {
	const est = await tipoVeiculo.estrutura();
	if (!est.cargas) return { disponivel: false, tabela: false, parametro: false };
	const [p] = await consultar(`SELECT PREVISAO_VIAGENS v FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	const parametro = !!p && String(p.v || '').toUpperCase() === 'S';
	return { disponivel: parametro, tabela: true, parametro };
}

const lerCargas = async (codigo, t) => {
	const est = await tipoVeiculo.estrutura();
	return consultar(`SELECT c.TIPO_VEICULO_ID tipo_veiculo_id, TRIM(tv.DESCRICAO) descricao, ${est.ativo ? "COALESCE(tv.ATIVO, 'S')" : "'S'"} ativo,
			${est.valorKm ? 'COALESCE(tv.VALOR_KM, 0)' : '0'} valor_km, c.QUANTIDADE quantidade
		FROM ${PRI()}.carga_produto_tipoveiculo c JOIN ${PUB()}.cad_tipoveiculo tv ON tv.ID = c.TIPO_VEICULO_ID
		WHERE c.PRODUTO_ID = :codigo ORDER BY c.QUANTIDADE DESC, tv.DESCRICAO`, { codigo }, t)
		.then((l) => l.map((x) => ({ ...x, tipo_veiculo_id: Number(x.tipo_veiculo_id), valor_km: Number(x.valor_km) || 0, quantidade: Number(x.quantidade) || 0 })));
};
const textoCargas = (lista) => lista.map((c) => `${c.descricao}: ${qtd(c.quantidade)}`).join('; ');

/**
 * Validação sem banco: { cargas, problemas }. tiposExistentes = Map código → { descricao, ativo }. Tipo repetido,
 * inexistente ou quantidade zero/negativa = problema. Tipo inativo só pode continuar se já estava gravado no produto.
 */
function validarCargas(corpo, tiposExistentes, gravados = new Set()) {
	const lista = Array.isArray(corpo && corpo.cargas) ? corpo.cargas : null;
	if (!lista) return { cargas: [], problemas: ['Informe a lista de capacidades por tipo de veículo.'] };
	const problemas = [];
	const cargas = [];
	const vistos = new Set();
	lista.forEach((item, i) => {
		const tipo = Number(item && item.tipo_veiculo_id) || 0;
		const quantidade = numero(item && item.quantidade);
		const t = tiposExistentes.get(tipo);
		if (!tipo) { problemas.push(`Linha ${i + 1}: escolha o tipo de veículo.`); return; }
		if (!t) { problemas.push(`Linha ${i + 1}: o tipo de veículo ${tipo} não existe.`); return; }
		if (t.ativo === 'N' && !gravados.has(tipo)) { problemas.push(`Linha ${i + 1}: o tipo de veículo ${t.descricao} está inativo.`); return; }
		if (vistos.has(tipo)) { problemas.push(`Linha ${i + 1}: o tipo ${t.descricao} já está na lista.`); return; }
		vistos.add(tipo);
		if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > MAX_QUANTIDADE) {
			problemas.push(`Linha ${i + 1}: informe a quantidade por viagem do ${t.descricao} (maior que zero).`);
			return;
		}
		cargas.push({ tipo_veiculo_id: tipo, descricao: t.descricao, quantidade: Math.round(quantidade * 1e7) / 1e7 });
	});
	return { cargas, problemas };
}

async function produtoDaRota(req, res, permissao) {
	if (!(await pode(req, permissao))) { res.status(403).json({ message: aviso(permissao) }); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [p] = codigo ? await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PUB()}.cad_prod WHERE CODIGO = :codigo`, { codigo }) : [];
	if (!p) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return p;
}

module.exports.disponivel = async function (req, res) {
	try {
		const d = await disponibilidade();
		res.json({ ...d, tipos: d.tabela ? await tipoVeiculo.ativos() : [] });
	} catch (erro) {
		console.error('Capacidade por tipo de veículo (disponível):', erro);
		res.status(500).json({ message: 'Erro ao consultar a capacidade por tipo de veículo.' });
	}
};

module.exports.listar = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const d = await disponibilidade();
		if (!d.tabela) return res.json({ ...d, produto: p.codigo, itens: [], tipos: [], pode_alterar: false, aviso: '' });
		const podeAlterar = await pode(req, PERM.alterar);
		res.json({
			...d, produto: p.codigo, itens: await lerCargas(p.codigo), tipos: await tipoVeiculo.ativos(),
			pode_alterar: !!podeAlterar, aviso: podeAlterar ? '' : aviso(PERM.alterar),
		});
	} catch (erro) {
		console.error('Capacidade por tipo de veículo do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar a capacidade por tipo de veículo do produto.' });
	}
};

module.exports.gravar = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.alterar);
		if (!p) return;
		const d = await disponibilidade();
		if (!d.tabela) return res.status(422).json({ message: SEM_TABELA, problemas: [SEM_TABELA] });
		const est = await tipoVeiculo.estrutura();
		const tipos = await consultar(`SELECT ID id, TRIM(DESCRICAO) descricao, ${est.ativo ? "COALESCE(ATIVO, 'S')" : "'S'"} ativo
			FROM ${PUB()}.cad_tipoveiculo WHERE ID <> 0`);
		const antes = await lerCargas(p.codigo);
		const { cargas, problemas } = validarCargas(req.body, new Map(tipos.map((t) => [Number(t.id), t])), new Set(antes.map((c) => c.tipo_veiculo_id)));
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), problemas });
		if (textoCargas(antes) === textoCargas([...cargas].sort((a, b) => b.quantidade - a.quantidade || a.descricao.localeCompare(b.descricao)))) {
			return res.json({ message: 'Nada foi alterado.', itens: antes });
		}
		await publico.transaction(async (t) => {
			await executar(`DELETE FROM ${PRI()}.carga_produto_tipoveiculo WHERE PRODUTO_ID = :codigo`, { codigo: p.codigo }, t);
			for (const c of cargas) {
				await executar(`INSERT INTO ${PRI()}.carga_produto_tipoveiculo (PRODUTO_ID, TIPO_VEICULO_ID, QUANTIDADE) VALUES (:codigo, :tipo, :quantidade)`,
					{ codigo: p.codigo, tipo: c.tipo_veiculo_id, quantidade: c.quantidade }, t);
			}
		});
		const depois = await lerCargas(p.codigo);
		await auditoria.registrar(req, {
			tabela: 'cad_prod', entidade: 'Produto', registroId: p.codigo, acao: 'A', descricao: p.descricao,
			antes: { cargas_tipo_veiculo: textoCargas(antes) }, depois: { cargas_tipo_veiculo: textoCargas(depois) },
			rotulos: { cargas_tipo_veiculo: 'Capacidade por tipo de veículo' },
		}).catch((e) => console.error('[produto_cargas] auditoria:', e.message));
		res.json({ message: 'Capacidade por tipo de veículo gravada.', itens: depois });
	} catch (erro) {
		console.error('Gravar capacidade por tipo de veículo:', erro);
		res.status(500).json({ message: 'Não foi possível gravar a capacidade por tipo de veículo agora.' });
	}
};

module.exports.interno = { validarCargas, disponibilidade, lerCargas };
