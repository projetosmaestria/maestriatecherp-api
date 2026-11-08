const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const parametrosWeb = require('../../utils/parametros_web');
const { todos, TAMANHOS_FONTE } = require('../../utils/parametros_catalogo');

/*
 * Preferências de cada usuário no SAX Web (por enquanto, o tamanho das letras).
 *
 * Gravadas na tabela do desktop configuracao_grid_usuario (banco público), a mesma das colunas das grids
 * (controllers/geral/grid_preferencia.js), com FORMULARIO = 'SAXWEB:preferencias' e COMPONENTE = 'usuario' e as
 * preferências em JSON em CONFIGURACAO — o desktop só lê os próprios formulários, então não há conflito.
 * Sem escolha do usuário vale o padrão do sistema (Parâmetros do sistema > Aparência do SAX Web >
 * Tamanho das letras padrão, principal.parametros_web), e sem ele, Normal.
 */

const FORMULARIO = 'SAXWEB:preferencias';
const COMPONENTE = 'usuario';
// Percentual aplicado no tamanho base da página (font-size do <html>) em cada nível
const PERCENTUAIS = { pequeno: 90, normal: 100, grande: 112, muito_grande: 125 };
const NIVEIS = Object.keys(TAMANHOS_FONTE);

const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

/** Preferências gravadas do usuário ({} quando não há). */
async function lerUsuario(usuario) {
	if (!usuario) return {};
	const [r] = await consultar(`SELECT CONFIGURACAO c FROM configuracao_grid_usuario
		WHERE LIG_ID_USUARIO = :usuario AND FORMULARIO = :formulario AND COMPONENTE = :componente ORDER BY ID DESC LIMIT 1`,
	{ usuario, formulario: FORMULARIO, componente: COMPONENTE });
	if (!r) return {};
	try {
		const dados = JSON.parse(Buffer.isBuffer(r.c) ? r.c.toString('latin1') : r.c);
		return dados && typeof dados === 'object' ? dados : {};
	} catch (e) {
		return {};
	}
}

/** Grava as preferências (objeto vazio apaga o registro). */
async function gravarUsuario(usuario, preferencias) {
	await publico.query('DELETE FROM configuracao_grid_usuario WHERE LIG_ID_USUARIO = :usuario AND FORMULARIO = :formulario AND COMPONENTE = :componente',
		{ replacements: { usuario, formulario: FORMULARIO, componente: COMPONENTE } });
	if (!Object.keys(preferencias).length) return;
	await publico.query(`INSERT INTO configuracao_grid_usuario (LIG_ID_USUARIO, FORMULARIO, COMPONENTE, CONFIGURACAO, PADRAO)
		VALUES (:usuario, :formulario, :componente, :configuracao, NULL)`,
	{ replacements: { usuario, formulario: FORMULARIO, componente: COMPONENTE, configuracao: JSON.stringify(preferencias) } });
}

/** Padrão do sistema para o tamanho das letras ('normal' sem o parâmetro). */
async function padraoFonte() {
	const { tamanho_fonte_padrao: v } = await parametrosWeb.ler({ tamanho_fonte_padrao: todos('sistema').tamanho_fonte_padrao });
	return NIVEIS.includes(v) ? v : 'normal';
}

/**
 * Tamanho das letras do usuário: { escolhido (null = segue o padrão), padrao, tamanho (o que vale), percentual }.
 * Nunca falha: qualquer erro de leitura cai no Normal.
 */
async function tamanhoFonte(usuario) {
	let escolhido = null;
	let padrao = 'normal';
	try {
		const [prefs, p] = await Promise.all([lerUsuario(usuario), padraoFonte()]);
		padrao = p;
		escolhido = NIVEIS.includes(prefs.tamanho_fonte) ? prefs.tamanho_fonte : null;
	} catch (erro) {
		console.error('Preferências do usuário (tamanho das letras):', erro.message);
	}
	const tamanho = escolhido || padrao;
	return { escolhido, padrao, tamanho, percentual: PERCENTUAIS[tamanho] };
}

module.exports = { NIVEIS, PERCENTUAIS, TAMANHOS_FONTE, lerUsuario, gravarUsuario, tamanhoFonte };
