const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar } = require('./cliente');
const { ErroDocumento, traduzir } = require('./erros');
const { SITUACOES: NOMES } = require('../../vendas/mdfe_tabelas');
const { placaLimpa } = require('../../vendas/mdfe_cadastro/regras');
const mdfe = require('./mdfe');

/*
 * MDF-e em aberto (autorizado e não encerrado), que faz a SEFAZ recusar o próximo. O desktop não avisa.
 *   - doVeiculo: os gravados no SAX, para o aviso do cadastro e da transmissão. Só avisa: o MDF-e pode ter sido encerrado fora
 *     do SAX, e quem recusa é a SEFAZ.
 *   - naSefaz: a relação que a própria SEFAZ tem para o CNPJ da empresa, esteja o MDF-e no SAX ou não.
 * Vale para as filiais com o mesmo CNPJ base. De filial não liberada ao usuário, só se diz que existe.
 *
 * Rejeições, todas por MDF-e ainda aberto: 611 mesma placa, tipo de emitente e UF de descarregamento; 662 mesma placa e tipo de
 * emitente no sentido oposto; 462 mesma placa, há mais de 5 dias, com até 2 UF de percurso; 686 qualquer placa, há mais de 30 dias.
 */
const PRI = () => bancoEmpresa.banco('principal');
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const uf = (v) => texto(v).toUpperCase();
const dataReal = (v) => (/^[1-9]\d{3}-\d{2}-\d{2}$/.test(texto(v)) && texto(v) > '1900-01-01' ? texto(v) : '');
const LIMITE = 50;
const NOME_EMPRESA = "COALESCE(NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL), '')";
const CAMPOS = `M.codigo, M.filial, M.numero_mdfe, TRIM(S.SERIE) AS serie, ${NOME_EMPRESA} AS empresa, TRIM(M.veiculo_placa) AS placa, M.tipo_emitente,
	DATE_FORMAT(M.data_emissao, '%Y-%m-%d') AS data_emissao, DATE_FORMAT(M.data_transmissao, '%Y-%m-%d') AS data_transmissao,
	M.uf_carregamento, M.uf_descarregamento, M.situacao_mdfe, M.CANCELADA AS cancelada, M.chave_mdfe, M.protocolo_mdfe`;
const juncoes = () => `FROM ${PRI()}.cad_mdfe M LEFT JOIN ${PRI()}.series S ON S.CODIGO = M.serie AND S.FILIAL = M.filial LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = M.filial`;

/** Dias desde a autorização (a transmissão ou, sem ela, a emissão), pelo calendário de Brasília; null sem data. */
function diasEmAberto(m, agora) {
	const desde = dataReal(m.data_transmissao) || dataReal(m.data_emissao);
	return desde ? Math.max(0, Math.round((Date.parse(mdfe.dataHora(agora.toISOString()).data) - Date.parse(desde)) / 86400000)) : null;
}

/** Por que a SEFAZ deve recusar o MDF-e novo por causa do aberto: { rejeicao, motivo }. Puro. `novo.placa` sem hífen. */
function motivoDaRecusa(aberto, novo) {
	const mesmaPlaca = placaLimpa(aberto.placa) === novo.placa;
	const mesmoTipo = Boolean(int(novo.tipo_emitente)) && int(aberto.tipo_emitente) === int(novo.tipo_emitente);
	const [ini, fim, aIni, aFim] = [novo.uf_carregamento, novo.uf_descarregamento, aberto.uf_carregamento, aberto.uf_descarregamento].map(uf);
	if (mesmaPlaca && mesmoTipo && fim && fim === aFim) return { rejeicao: '611', motivo: `Mesma placa, tipo de emitente e UF de descarregamento (${fim}).` };
	if (mesmaPlaca && mesmoTipo && ini && fim && ini === aFim && fim === aIni) return { rejeicao: '662', motivo: `Mesma placa, no sentido oposto da viagem (${aIni} para ${aFim}).` };
	if (mesmaPlaca && aberto.dias > 5 && int(aberto.ufs_percurso) <= 2) return { rejeicao: '462', motivo: `Mesma placa, em aberto há ${aberto.dias} dias.` };
	if (aberto.dias > 30) return { rejeicao: '686', motivo: `Em aberto há ${aberto.dias} dias: acima de 30, impede novos MDF-e da empresa com qualquer placa.` };
	return { rejeicao: null, motivo: 'Mesma placa. Encerre-o se a viagem já terminou.' };
}

/** Filiais com o mesmo CNPJ base (as de CPF ou sem CNPJ, só elas mesmas). */
async function filiaisDoEmitente(filial) {
	const linhas = await b.consultar(`SELECT FILIAL AS filial, CNPJ AS cnpj FROM ${PRI()}.empresas`, {});
	const base = (l) => (so(l.cnpj).length === 14 ? so(l.cnpj).slice(0, 8) : '');
	const minha = linhas.find((l) => int(l.filial) === int(filial));
	if (!minha) return [];
	return base(minha) ? linhas.filter((l) => base(l) === base(minha)).map((l) => int(l.filial)) : [int(filial)];
}

/**
 * MDF-e em aberto que atrapalham o novo: { total, outras_empresas, mdfes }. `novo`: { filial, placa, tipo_emitente, uf_carregamento,
 * uf_descarregamento, ignorar (código do próprio MDF-e) }. O id sai sem codificar.
 */
async function doVeiculo(novo, { filialLiberada, agora = new Date() }) {
	const placa = placaLimpa(novo.placa);
	if (!int(novo.filial) || !placa) throw new ErroDocumento(422, 'Informe a empresa e a placa do veículo.');
	if (!(await filialLiberada(int(novo.filial)))) throw new ErroDocumento(404, 'Empresa não encontrada.');
	const filiais = await filiaisDoEmitente(novo.filial);
	if (!filiais.length) throw new ErroDocumento(404, 'Empresa não encontrada.');
	const [p] = await b.consultar(`SELECT AMBIENTE FROM ${PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: int(novo.filial) });
	const limite = new Date(Date.parse(mdfe.dataHora(agora.toISOString()).data) - 30 * 86400000).toISOString().slice(0, 10);
	// O de outro ambiente não atrapalha; o desktop chegou a gravar 0, que vale como o da empresa
	const linhas = await b.consultar(`SELECT ${CAMPOS}, (SELECT COUNT(*) FROM ${PRI()}.cad_mdfe_trajeto X WHERE X.codigo_mdfe = M.codigo) AS ufs_percurso ${juncoes()}
		WHERE M.situacao_mdfe = 'A' AND COALESCE(M.CANCELADA, 'N') <> 'S' AND M.codigo NOT IN (0, :ignorar) AND M.filial IN (:filiais)
			AND COALESCE(M.ambiente_mdfe, 0) NOT IN (:outro) AND (REPLACE(M.veiculo_placa, '-', '') = :placa OR M.data_emissao < :limite)
		ORDER BY M.data_emissao, M.codigo`, { ignorar: int(novo.ignorar), filiais, outro: int(p && p.AMBIENTE) === 1 ? 2 : 1, placa, limite });
	const lista = [];
	let outras = 0;
	for (const l of linhas) {
		const m = { ...l, dias: diasEmAberto(l, agora) };
		const r = motivoDaRecusa(m, { ...novo, placa });
		if (!r.rejeicao && placaLimpa(m.placa) !== placa) continue;
		if (!(await filialLiberada(int(m.filial)))) { outras += 1; continue; }
		lista.push({
			id: m.codigo, numero: int(m.numero_mdfe), serie: texto(m.serie), empresa: texto(m.empresa), placa: texto(m.placa), data_emissao: dataReal(m.data_emissao), dias: m.dias,
			uf_carregamento: uf(m.uf_carregamento), uf_descarregamento: uf(m.uf_descarregamento), ...r, pode_encerrar: mdfe.acoes({ situacao: 'A', chave: m.chave_mdfe }).pode_encerrar,
		});
	}
	lista.sort((x, y) => Boolean(y.rejeicao) - Boolean(x.rejeicao));
	return { total: lista.length + outras, outras_empresas: outras, mdfes: lista.slice(0, LIMITE) };
}

/** Erro da consulta na SEFAZ, com a mensagem para o usuário. */
function erroDaConsulta(e) {
	const corpo = e.corpo || {};
	const codigo = e.codigo || corpo.codigo;
	// SysNF anterior a esta consulta: o endereço cai na rota da chave de acesso
	if ([400, 404, 405].includes(Number(e.status)) && !codigo) return new ErroDocumento(503, 'O SysNF deste servidor ainda não tem a consulta de MDF-e em aberto. Peça ao suporte a atualização do SysNF.', { codigo: 'sysnf_desatualizado' });
	if (codigo === 'consulta_recusada') return new ErroDocumento(502, `A SEFAZ recusou a consulta: ${corpo.cStat ? `(${corpo.cStat}) ` : ''}${corpo.xMotivo || corpo.erro || e.message}`, { codigo });
	if (codigo === 'sefaz_sem_resposta') return new ErroDocumento(503, 'A SEFAZ não respondeu agora. Tente de novo em alguns minutos.', { codigo });
	if (codigo === 'emitente_nao_cadastrado') return new ErroDocumento(409, 'A empresa não está cadastrada no SysNF (Empresas > Parâmetros da empresa > SysNF).', { codigo });
	return traduzir(e);
}

/** Relação da SEFAZ dos MDF-e não encerrados da empresa, com o que o SAX sabe de cada um. O id sai sem codificar. */
async function naSefaz(filial, { filialLiberada, http, env, agora = new Date() }) {
	if (!int(filial)) throw new ErroDocumento(422, 'Informe a empresa.');
	const [empresa] = (await filialLiberada(int(filial))) ? await b.consultar(`SELECT E.FILIAL AS filial, E.CNPJ AS cnpj, ${NOME_EMPRESA} AS nome FROM ${PRI()}.empresas E WHERE E.FILIAL = :f`, { f: int(filial) }) : [];
	if (!empresa) throw new ErroDocumento(404, 'Empresa não encontrada.');
	const config = await parametros.ler(filial);
	mdfe.exigirConfiguracao(config, env);
	const ambiente = await mdfe.lerAmbiente(filial);
	let d;
	try {
		d = (await requisitar(config, { caminho: `/api/v1/mdfe/nao-encerrados?empresa_cnpj=${so(empresa.cnpj)}&ambiente=${ambiente}`, http, env: env || process.env })).dados;
	} catch (e) { throw erroDaConsulta(e); }
	const abertos = (Array.isArray(d.mdfes) ? d.mdfes : []).filter((m) => /^\d{44}$/.test(so(m.chave_acesso)));
	const chaves = [...new Set(abertos.map((m) => so(m.chave_acesso)))];
	const gravados = new Map();
	for (const l of chaves.length ? await b.consultar(`SELECT ${CAMPOS} ${juncoes()} WHERE M.chave_mdfe IN (:chaves) AND M.codigo <> 0 ORDER BY M.codigo`, { chaves }) : []) {
		const liberado = await filialLiberada(int(l.filial));
		const chave = so(l.chave_mdfe);
		if (liberado || !gravados.has(chave)) gravados.set(chave, { ...l, liberado });
	}
	const mdfes = abertos.map((a) => {
		const chave = so(a.chave_acesso);
		const m = gravados.get(chave);
		const base = { chave, protocolo: so(a.protocolo) || null, numero: Number(chave.slice(25, 34)), serie: String(Number(chave.slice(22, 25))), no_sax: Boolean(m), sem_acesso: Boolean(m && !m.liberado) };
		const vazio = { id: null, situacao: null, situacao_nome: null, placa: null, data_emissao: null, dias: null, uf_carregamento: null, uf_descarregamento: null, pode_encerrar: false, pode_consultar: false };
		if (!m || !m.liberado) return { ...vazio, ...base };
		const situacao = texto(m.cancelada) === 'S' ? 'C' : texto(m.situacao_mdfe) || 'N';
		const pode = mdfe.acoes({ situacao, chave, protocolo: m.protocolo_mdfe });
		return {
			...base, id: m.codigo, serie: texto(m.serie) || base.serie, situacao, situacao_nome: NOMES[situacao] || situacao, placa: texto(m.placa), data_emissao: dataReal(m.data_emissao) || null,
			dias: diasEmAberto(m, agora), uf_carregamento: uf(m.uf_carregamento), uf_descarregamento: uf(m.uf_descarregamento), pode_encerrar: pode.pode_encerrar, pode_consultar: pode.pode_consultar_sefaz,
		};
	});
	const n = mdfes.length;
	return {
		filial: int(filial), empresa: texto(empresa.nome), ambiente, ...(d.simulado ? { simulado: true } : {}),
		mensagem: n ? `A SEFAZ tem ${n} MDF-e em aberto desta empresa.` : 'A SEFAZ não tem nenhum MDF-e em aberto desta empresa.', mdfes,
	};
}

module.exports = { doVeiculo, naSefaz, motivoDaRecusa, diasEmAberto };
