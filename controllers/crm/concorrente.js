const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');

/*
 * CRM e BI: concorrentes (193 - CRM Lista de Concorrentes; TFRM_ConsultaConcorrente e TFRM_CadastroConcorrenteNovo do
 * SAX desktop), tabelas crm_concorrente e crm_concorrente_endereco do banco principal.
 *
 * No SAX Web o concorrente não tem tela própria (decisão de 11/12/2026): é cadastrado e alterado pela busca da aba
 * "Concorrentes" da oportunidade (helpers/buscas/concorrente.js do front). A lista da oportunidade fica em
 * controllers/crm/oportunidade_concorrente.js.
 *
 * Regras do desktop mantidas: nome obrigatório (até 100). Diferenças aprovadas:
 *   - nome único, sem diferenciar maiúsculas (o desktop não conferia);
 *   - endereço opcional e um só (o "endereço principal", o primeiro gravado; o desktop exigia pelo menos um e aceitava
 *     vários): os demais endereços gravados pelo desktop ficam como estão;
 *   - o tipo do endereço (obrigatório no banco) é o Status marcado como tipo de endereço chamado "Comercial" (ou o
 *     primeiro marcado); sem nenhum, a API cria o Status "Comercial" na primeira gravação de endereço;
 *   - os contatos (pessoas do cadastro de clientes) não vêm para a web; os gravados pelo desktop ficam;
 *   - observação em texto simples (a gravada em RTF pelo desktop volta como texto e só é trocada se o usuário mudar);
 *   - a exclusão confere as oportunidades que usam o concorrente e responde 409 (não há como inativar: a tabela não tem
 *     situação).
 *
 * A consulta (GET) não é barrada: é a busca usada pela aba da oportunidade.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const PERMISSAO = '193';
const ITEM = '193 - CRM Lista de Concorrentes';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const FUNCOES = { '02': 'Inserir', '03': 'Alterar', '04': 'Excluir' };
const ACOES = { '02': 'cadastrar concorrentes', '03': 'alterar concorrentes', '04': 'excluir concorrentes' };
const ROTULOS = {
	descricao: 'Nome', telefone: 'Telefone comercial', observacao: 'Observação',
	cep: 'CEP', endereco: 'Endereço', numero: 'Número', bairro: 'Bairro', complemento: 'Complemento', cidade: 'Cidade', uf: 'UF',
};
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];

async function semPermissao(req, res, funcao) {
	if (await helper.verificarPermissao(`${PERMISSAO}.${funcao}`, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para ${ACOES[funcao]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${ITEM} &gt; Marcar ${FUNCOES[funcao]} (${PERMISSAO}.${funcao})</small>`,
	});
	return true;
}

const dataSql = (coluna) => `DATE_FORMAT(NULLIF(${coluna}, '0000-00-00'), '%Y-%m-%d')`;
// Endereço principal: o primeiro gravado
const PRINCIPAL_END = (alias) => `(SELECT MIN(x.ID_REGISTRO) FROM ${PRI}.crm_concorrente_endereco x WHERE x.LIG_ID_CONCORRENTE = ${alias}.ID_CONCORRENTE)`;

const CAMPOS = () => `c.ID_CONCORRENTE codigo, TRIM(c.DESCRICAO) descricao, TRIM(COALESCE(c.TEL_COMERCIAL, '')) telefone,
	${dataSql('c.DATA_CADASTRO')} data_cadastro, ${dataSql('c.DATA_ALTERACAO')} data_alteracao,
	TRIM(COALESCE(en.LOCALIDADE, '')) cidade, TRIM(COALESCE(en.UF, '')) uf,
	(SELECT COUNT(DISTINCT oc.LIG_ID_OPORTUNIDADE) FROM ${PRI}.crm_oportunidade_concorrencia oc WHERE oc.LIG_ID_CONCORRENTE = c.ID_CONCORRENTE) qtd_oportunidades`;
const ORIGEM = () => `${PRI}.crm_concorrente c LEFT JOIN ${PRI}.crm_concorrente_endereco en ON en.ID_REGISTRO = ${PRINCIPAL_END('c')}`;
const ORDENS = { codigo: 'c.ID_CONCORRENTE', descricao: 'c.DESCRICAO', data_cadastro: 'c.DATA_CADASTRO', cidade: 'en.LOCALIDADE' };

function ordenacao(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENS[pedida.campo]) return `${ORDENS[pedida.campo]} ${direcao}, c.ID_CONCORRENTE ${direcao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'c.DESCRICAO ASC, c.ID_CONCORRENTE ASC';
}

/** GET /crm_concorrente — texto (nome, telefone, cidade ou código), ids, ordem, offset, limit (-1 = todos), somente_total. */
async function listar(req, res) {
	const q = req.query || {};
	try {
		const where = [];
		const repl = {};
		const texto = String(q.texto || '').trim();
		if (texto) {
			repl.texto = `%${texto}%`;
			const partes = ['c.DESCRICAO LIKE :texto', 'c.TEL_COMERCIAL LIKE :texto', 'en.LOCALIDADE LIKE :texto'];
			if (/^\d+$/.test(texto)) { partes.push('c.ID_CONCORRENTE = :numero'); repl.numero = Number(texto); }
			where.push(`(${partes.join(' OR ')})`);
		}
		if (q.ids) {
			const ids = String(q.ids).split(',').map(Number).filter((n) => n > 0);
			where.push(ids.length ? `c.ID_CONCORRENTE IN (${ids.join(',')})` : '1 = 0');
		}
		const filtro = where.length ? `WHERE ${where.join(' AND ')}` : '';
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });
		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${CAMPOS()} FROM ${ORIGEM()} ${filtro} ORDER BY ${ordenacao(q)}${pagina}`, repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.error('Erro ao listar os concorrentes do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar os concorrentes.' });
	}
}

/** Concorrente com a observação (RTF do desktop como texto) e o endereço principal. */
async function lerRegistro(id, transaction) {
	const [registro] = await consultar(`SELECT ${CAMPOS()}, c.OBSERVACAO observacao,
			en.ID_REGISTRO endereco_id, TRIM(COALESCE(en.CEP, '')) end_cep, TRIM(COALESCE(en.ENDERECO, '')) end_endereco,
			TRIM(COALESCE(en.NUMERO, '')) end_numero, TRIM(COALESCE(en.BAIRRO, '')) end_bairro, TRIM(COALESCE(en.COMPLEMENTO, '')) end_complemento,
			TRIM(COALESCE(en.IBGE, '')) end_ibge
		FROM ${ORIGEM()} WHERE c.ID_CONCORRENTE = :id`, { id: Number(id) || 0 }, transaction);
	if (!registro) return null;
	registro.observacao_rtf = ehRtf(registro.observacao);
	registro.observacao_gravada = registro.observacao || '';
	registro.observacao = registro.observacao_rtf ? rtfParaTexto(registro.observacao) : (registro.observacao || '');
	registro.endereco = registro.endereco_id ? {
		cep: registro.end_cep, endereco: registro.end_endereco, numero: registro.end_numero, bairro: registro.end_bairro,
		complemento: registro.end_complemento, cidade: registro.cidade, uf: registro.uf, ibge: registro.end_ibge,
	} : null;
	for (const campo of ['end_cep', 'end_endereco', 'end_numero', 'end_bairro', 'end_complemento', 'end_ibge']) delete registro[campo];
	return registro;
}

// Valores comparados no histórico de alterações
function paraLog(r) {
	if (!r) return r;
	const e = r.endereco || {};
	return {
		descricao: r.descricao, telefone: r.telefone, observacao: r.observacao,
		cep: e.cep || '', endereco: e.endereco || '', numero: e.numero || '', bairro: e.bairro || '', complemento: e.complemento || '',
		cidade: e.cidade || '', uf: e.uf || '',
	};
}

/** GET /crm_concorrente/:id */
async function ler(req, res) {
	try {
		const registro = await lerRegistro(helper.verificarDecodificarPk(req.params.id));
		if (!registro) return res.status(404).json({ message: 'Concorrente não encontrado.' });
		res.json(semInternos(registro));
	} catch (erro) {
		console.error('Erro ao ler o concorrente do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar o concorrente.' });
	}
}

const texto = (v) => String(v ?? '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/**
 * Valida o corpo e monta as colunas gravadas. Na alteração só entram os campos enviados.
 * endereco: objeto (vazio ou null = sem endereço; na alteração, retira o endereço principal).
 * Devolve { colunas, endereco (undefined = não mexer, null = retirar), problemas }.
 */
function montar(body, atual) {
	const criando = !atual;
	const colunas = {};
	const problemas = [];
	const veio = (campo) => criando || body[campo] !== undefined;

	if (veio('descricao')) {
		colunas.DESCRICAO = texto(body.descricao);
		if (!colunas.DESCRICAO) problemas.push('Informe o nome do concorrente.');
		else if (colunas.DESCRICAO.length > 100) problemas.push('O nome deve ter até 100 caracteres.');
	}
	if (veio('telefone')) {
		colunas.TEL_COMERCIAL = texto(body.telefone) || null;
		if (colunas.TEL_COMERCIAL && colunas.TEL_COMERCIAL.length > 20) problemas.push('O telefone deve ter até 20 caracteres.');
	}
	if (body.observacao !== undefined) {
		const obs = String(body.observacao ?? '');
		// Observação em RTF do desktop que o usuário não mudou continua como está (com a formatação)
		if (!atual || obs !== atual.observacao) colunas.OBSERVACAO = obs.trim() ? obs : null;
	}

	let endereco;
	if (body.endereco !== undefined) {
		const e = body.endereco || {};
		const valores = {
			cep: texto(e.cep), endereco: texto(e.endereco), numero: texto(e.numero), bairro: texto(e.bairro),
			complemento: texto(e.complemento), cidade: texto(e.cidade), uf: texto(e.uf).toUpperCase(), ibge: digitos(e.ibge),
		};
		if (!Object.values(valores).some(Boolean)) endereco = null;
		else {
			const cep = digitos(valores.cep);
			if (cep.length !== 8) problemas.push('Informe o CEP do endereço (8 números).');
			if (!valores.endereco) problemas.push('Informe o endereço (rua, avenida...).');
			if (valores.numero.length > 5) problemas.push('O número do endereço deve ter até 5 caracteres.');
			for (const [campo, rotulo] of [['endereco', 'O endereço'], ['bairro', 'O bairro'], ['complemento', 'O complemento'], ['cidade', 'A cidade']]) {
				if (valores[campo].length > 100) problemas.push(`${rotulo} deve ter até 100 caracteres.`);
			}
			if (valores.uf && !UFS.includes(valores.uf)) problemas.push(`A UF "${valores.uf}" não existe.`);
			if (valores.ibge.length > 10) problemas.push('O código IBGE da cidade deve ter até 10 números.');
			endereco = { ...valores, cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : valores.cep };
		}
	}
	return { colunas, endereco, problemas };
}

// Nome repetido (sem diferenciar maiúsculas)
async function repetido(descricao, id) {
	if (!descricao) return null;
	const [r] = await consultar(`SELECT ID_CONCORRENTE id FROM ${PRI}.crm_concorrente WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID_CONCORRENTE <> :id LIMIT 1`,
		{ descricao, id: Number(id) || 0 });
	return r ? `Já existe um concorrente com este nome (código ${r.id}).` : null;
}

/**
 * Tipo do endereço (crm_concorrente_endereco.LIG_ID_TIPO_ENDERECO, chave estrangeira para publico.cad_status): o
 * Status marcado como tipo de endereço chamado "Comercial" ou o primeiro marcado; sem nenhum, cria "Comercial".
 */
async function tipoEndereco(transaction) {
	const [tipo] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_status WHERE MOSTRAR_TIPOENDERECO = 'True'
		ORDER BY (UPPER(TRIM(DESCRICAO)) LIKE 'COMERCIA%') DESC, CODIGO LIMIT 1`, {}, transaction);
	if (tipo) return Number(tipo.CODIGO);
	const [criado] = await principal.query(`INSERT INTO ${PUB}.cad_status (DESCRICAO, COR, SITUACAO, DATA_CADASTRO, MOSTRAR_TIPOENDERECO)
		VALUES ('Comercial', 0, 'True', CURDATE(), 'True') ON DUPLICATE KEY UPDATE CODIGO = LAST_INSERT_ID(CODIGO)`,
	{ type: QueryTypes.INSERT, transaction });
	return Number(criado);
}

const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** Grava (inclui, altera ou retira) o endereço principal. */
async function gravarEndereco(id, endereco, atual, transaction) {
	if (endereco === undefined) return;
	const enderecoId = atual && atual.endereco_id;
	if (endereco === null) {
		if (enderecoId) await executar(`DELETE FROM ${PRI}.crm_concorrente_endereco WHERE ID_REGISTRO = :e`, { e: enderecoId }, transaction);
		return;
	}
	const valores = {
		cep: endereco.cep, endereco: endereco.endereco, numero: endereco.numero || null, bairro: endereco.bairro || null,
		complemento: endereco.complemento || null, cidade: endereco.cidade || null, uf: endereco.uf || null, ibge: endereco.ibge || null,
	};
	if (enderecoId) {
		await executar(`UPDATE ${PRI}.crm_concorrente_endereco SET CEP = :cep, ENDERECO = :endereco, NUMERO = :numero, BAIRRO = :bairro,
			COMPLEMENTO = :complemento, LOCALIDADE = :cidade, UF = :uf, IBGE = :ibge WHERE ID_REGISTRO = :e`, { ...valores, e: enderecoId }, transaction);
		return;
	}
	await executar(`INSERT INTO ${PRI}.crm_concorrente_endereco
		(LIG_ID_CONCORRENTE, LIG_ID_TIPO_ENDERECO, CEP, ENDERECO, NUMERO, BAIRRO, COMPLEMENTO, LOCALIDADE, UF, IBGE, DATA_CADASTRO)
		VALUES (:id, :tipo, :cep, :endereco, :numero, :bairro, :complemento, :cidade, :uf, :ibge, :data)`,
	{ ...valores, id, tipo: await tipoEndereco(transaction), data: hoje() }, transaction);
}

const semInternos = (r) => { if (r) { delete r.observacao_gravada; delete r.endereco_id; } return r; };

/** POST /crm_concorrente */
async function criar(req, res) {
	if (await semPermissao(req, res, '02')) return;
	try {
		const { colunas, endereco, problemas } = montar(req.body || {}, null);
		if (!problemas.length) { const r = await repetido(colunas.DESCRICAO, 0); if (r) problemas.push(r); }
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		colunas.DATA_CADASTRO = hoje();
		const id = await principal.transaction(async (transaction) => {
			const nomes = Object.keys(colunas);
			const [novo] = await principal.query(`INSERT INTO ${PRI}.crm_concorrente (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`,
				{ replacements: colunas, type: QueryTypes.INSERT, transaction });
			await gravarEndereco(novo, endereco, null, transaction);
			return novo;
		});
		const depois = await lerRegistro(id);
		await auditoria.registrar(req, { tabela: 'crm_concorrente', entidade: 'Concorrente', rotulos: ROTULOS, registroId: id, acao: 'I', depois: paraLog(depois), descricao: depois.descricao });
		res.status(201).json(semInternos(depois));
	} catch (erro) {
		console.error('Erro ao cadastrar o concorrente do CRM:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar o concorrente.' });
	}
}

/** PUT /crm_concorrente/:id */
async function alterar(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(id);
		if (!atual) return res.status(404).json({ message: 'Concorrente não encontrado.' });

		const { colunas, endereco, problemas } = montar(req.body || {}, atual);
		if (!problemas.length && colunas.DESCRICAO !== undefined) { const r = await repetido(colunas.DESCRICAO, id); if (r) problemas.push(r); }
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		colunas.DATA_ALTERACAO = hoje();
		await principal.transaction(async (transaction) => {
			const nomes = Object.keys(colunas);
			await executar(`UPDATE ${PRI}.crm_concorrente SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE ID_CONCORRENTE = :id_registro`,
				{ ...colunas, id_registro: id }, transaction);
			await gravarEndereco(id, endereco, atual, transaction);
		});
		const depois = await lerRegistro(id);
		await auditoria.registrar(req, { tabela: 'crm_concorrente', entidade: 'Concorrente', rotulos: ROTULOS, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json(semInternos(depois));
	} catch (erro) {
		console.error('Erro ao alterar o concorrente do CRM:', erro);
		res.status(500).json({ message: 'Erro ao alterar o concorrente.' });
	}
}

const USOS = () => [
	{ nome: 'oportunidade(s)', sql: `SELECT COUNT(DISTINCT LIG_ID_OPORTUNIDADE) qtd FROM ${PRI}.crm_oportunidade_concorrencia WHERE LIG_ID_CONCORRENTE = :codigo` },
];

/** DELETE /crm_concorrente/:ids — tudo ou nada: com algum concorrente em oportunidade, nenhum é excluído (409). */
async function excluir(req, res) {
	if (await semPermissao(req, res, '04')) return;
	const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	if (!ids.length) return res.status(422).json({ message: 'Informe os concorrentes a excluir.' });
	try {
		const registros = [];
		const emUsoLista = [];
		for (const id of ids) {
			const registro = await lerRegistro(id);
			if (!registro) continue;
			registros.push(registro);
			const usos = await emUso(USOS(), { codigo: id });
			if (usos.length) emUsoLista.push(`${id} - ${registro.descricao}: ${usos.join(', ')}`);
		}
		if (!registros.length) return res.status(404).json({ message: 'Concorrente(s) não encontrado(s).' });
		if (emUsoLista.length) {
			return res.status(409).json({
				message: `Nenhum concorrente foi excluído: há concorrentes usados em oportunidades, que precisam ser retirados delas antes.<br>${emUsoLista.join('<br>')}`,
				erros: emUsoLista,
			});
		}
		// Endereços e contatos saem junto (chave estrangeira com exclusão em cascata)
		await executar(`DELETE FROM ${PRI}.crm_concorrente WHERE ID_CONCORRENTE IN (${registros.map((r) => Number(r.codigo)).join(',')})`);
		for (const antes of registros) {
			await auditoria.registrar(req, { tabela: 'crm_concorrente', entidade: 'Concorrente', rotulos: ROTULOS, registroId: antes.codigo, acao: 'E', antes: paraLog(antes), descricao: antes.descricao });
		}
		res.json({ message: registros.length === 1 ? 'Concorrente excluído.' : `${registros.length} concorrentes excluídos.` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Concorrente em uso em outro cadastro do MaestriaTech (${tabela}).` });
		console.error('Erro ao excluir o concorrente do CRM:', erro);
		res.status(500).json({ message: 'Erro ao excluir os concorrentes.' });
	}
}

module.exports = { index: listar, read: ler, create: criar, update: alterar, delete: excluir, lerRegistro, ROTULOS };
