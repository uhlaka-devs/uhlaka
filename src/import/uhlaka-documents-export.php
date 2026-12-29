<?php
/**
 * Plugin Name: Uhlaka documents export
 * Description: Writes the library of a documents plugin (WP-Filebase) as one package for Uhlaka's import: categories, files, who could open them and their old addresses (Tools → Export for Uhlaka). Reads only; changes nothing.
 * Version: 1.1.0
 * Requires PHP: 7.4
 * Author: Uhlaka
 * Author URI: https://uhlaka.org
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 *
 * The package (ADR 0169 d11 of Uhlaka): a ZIP with `documents.json` at its
 * root and the files under `files/<path>`. Uhlaka's `src/import/filebase.ts`
 * reads it. One package format for every plugin: each plugin has a reader
 * here (`uhlaka_export_readers`), which says whether the site has it and turns
 * its rows into the package's categories and files, each file with the
 * addresses it was downloaded at. Files kept only elsewhere are left out and
 * counted.
 */

if ( ! defined( 'ABSPATH' ) && ! defined( 'UHLAKA_EXPORT_TEST' ) ) {
	exit;
}

/** A WordPress text (a name, a title) as plain words. */
function uhlaka_export_text( $text ) {
	$text = preg_replace( '/<[^>]*>/', '', (string) $text );
	return trim( html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
}

/** Whether a plugin gave it to some roles only: its list of roles is not empty. */
function uhlaka_export_limited( $roles ) {
	return trim( (string) $roles, '| ' ) !== '';
}

/** A path written as an address holds it, each part encoded. */
function uhlaka_export_address( $path ) {
	return implode( '/', array_map( 'rawurlencode', explode( '/', (string) $path ) ) );
}

/**
 * WP-Filebase's rows as the package's categories and files. Its files were
 * downloaded at `/download/<path>`, `/wpfb-file/<name>` and `/?wpfb_dl=<id>`,
 * under the site's own path (`$base`, such as `/blog`, or empty).
 *
 * @param array  $cats  Rows of `wpfb_cats`.
 * @param array  $files Rows of `wpfb_files`.
 * @param string $base  The site's path, with no slash at the end.
 * @return array{0:array,1:array}
 */
function uhlaka_export_wpfilebase( array $cats, array $files, $base = '' ) {
	$categories = array();
	foreach ( $cats as $row ) {
		$categories[] = array(
			'id'      => (int) $row['cat_id'],
			'parent'  => (int) ( $row['cat_parent'] ?? 0 ),
			'name'    => uhlaka_export_text( $row['cat_name'] ?? '' ),
			'path'    => trim( (string) ( $row['cat_path'] ?? '' ), '/' ),
			'order'   => (int) ( $row['cat_order'] ?? 0 ),
			'limited' => uhlaka_export_limited( $row['cat_user_roles'] ?? '' ),
		);
	}
	$listed = array();
	foreach ( $files as $row ) {
		$id     = (int) $row['file_id'];
		$path   = ltrim( str_replace( '\\', '/', (string) ( $row['file_path'] ?? '' ) ), '/' );
		$name   = (string) ( $row['file_name'] ?? basename( $path ) );
		$listed[] = array(
			'id'          => $id,
			'category'    => (int) ( $row['file_category'] ?? 0 ),
			'title'       => uhlaka_export_text( ( $row['file_display_name'] ?? '' ) !== '' ? $row['file_display_name'] : $name ),
			'description' => uhlaka_export_text( $row['file_description'] ?? '' ),
			'date'        => (string) ( $row['file_date'] ?? '' ),
			'hidden'      => ! empty( $row['file_offline'] ),
			'limited'     => uhlaka_export_limited( $row['file_user_roles'] ?? '' ),
			'downloads'   => (int) ( $row['file_hits'] ?? 0 ),
			'path'        => $path,
			'name'        => $name,
			'remote'      => ! empty( $row['file_remote_uri'] ),
			'addresses'   => array(
				$base . '/download/' . uhlaka_export_address( $path ),
				$base . '/wpfb-file/' . uhlaka_export_address( $name ),
				$base . '/?wpfb_dl=' . $id,
			),
		);
	}
	return array( $categories, $listed );
}

/**
 * The package written at `$zip_path`: the categories and files a reader
 * gave, each file read from `$folder` at its `path`. Returns what it holds
 * and what it left out.
 *
 * @param string $source   The plugin it comes from, such as `wp-filebase`.
 * @param array  $categories The package's categories.
 * @param array  $files    The package's files; one marked `remote` is kept elsewhere and left out.
 * @param string $folder   The plugin's folder, where each `path` starts.
 * @param string $site     The site's address.
 * @param string $zip_path Where to write the ZIP.
 * @return array{categories:int,files:int,remote:int,missing:string[]}
 */
function uhlaka_export_package( $source, array $categories, array $files, $folder, $site, $zip_path ) {
	$root = realpath( $folder );
	if ( false === $root ) {
		throw new RuntimeException( 'The plugin\'s folder was not found: ' . $folder );
	}
	$zip = new ZipArchive();
	if ( true !== $zip->open( $zip_path, ZipArchive::CREATE | ZipArchive::OVERWRITE ) ) {
		throw new RuntimeException( 'The package could not be written at ' . $zip_path );
	}
	$listed  = array();
	$remote  = 0;
	$missing = array();
	foreach ( $files as $file ) {
		if ( ! empty( $file['remote'] ) ) {
			++$remote;
			continue;
		}
		$path = (string) $file['path'];
		$full = '' === $path ? false : realpath( $root . '/' . $path );
		// Only a file inside the plugin's folder: a path that climbs out of it is never read.
		if ( false === $full || ! is_file( $full ) || strpos( str_replace( '\\', '/', $full ), str_replace( '\\', '/', $root ) . '/' ) !== 0 ) {
			$missing[] = $path;
			continue;
		}
		$zip->addFile( $full, 'files/' . $path );
		unset( $file['remote'] );
		$listed[] = $file;
	}
	$index = array(
		'format'     => 'uhlaka-documents',
		'version'    => 1,
		'source'     => (string) $source,
		'site'       => (string) $site,
		'categories' => $categories,
		'files'      => $listed,
	);
	$zip->addFromString( 'documents.json', json_encode( $index, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ) );
	if ( true !== $zip->close() ) {
		throw new RuntimeException( 'The package could not be finished; is there room on the server?' );
	}
	return array(
		'categories' => count( $categories ),
		'files'      => count( $listed ),
		'remote'     => $remote,
		'missing'    => $missing,
	);
}

if ( ! function_exists( 'add_action' ) ) {
	return;
}

/**
 * The plugins this exporter reads, by the source their package names: each
 * with its name, whether the site has it (`found`: how many files, or null),
 * and its rows read as the package's (`read`: categories, files, folder).
 */
function uhlaka_export_readers() {
	global $wpdb;
	return array(
		'wp-filebase' => array(
			'label' => 'WP-Filebase',
			'found' => function () use ( $wpdb ) {
				$table = $wpdb->prefix . 'wpfb_files';
				return $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) === $table ? (int) $wpdb->get_var( "SELECT COUNT(*) FROM `$table`" ) : null;
			},
			'read'  => function () use ( $wpdb ) {
				$cats    = (array) $wpdb->get_results( 'SELECT * FROM `' . $wpdb->prefix . 'wpfb_cats`', ARRAY_A );
				$files   = (array) $wpdb->get_results( 'SELECT * FROM `' . $wpdb->prefix . 'wpfb_files`', ARRAY_A );
				$options = get_option( 'wpfilebase' );
				$folder  = is_array( $options ) && ! empty( $options['upload_path'] ) ? $options['upload_path'] : 'wp-content/uploads/filebase';
				$base    = rtrim( (string) wp_parse_url( home_url(), PHP_URL_PATH ), '/' );
				list( $categories, $listed ) = uhlaka_export_wpfilebase( $cats, $files, $base );
				return array( $categories, $listed, path_is_absolute( $folder ) ? $folder : ABSPATH . $folder );
			},
		),
	);
}

add_action(
	'admin_menu',
	function () {
		add_management_page( 'Export for Uhlaka', 'Export for Uhlaka', 'manage_options', 'uhlaka-documents-export', 'uhlaka_export_screen' );
	}
);

/** The screen under Tools: each documents plugin found on the site, with a button. */
function uhlaka_export_screen() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	echo '<div class="wrap"><h1>Export for Uhlaka</h1>';
	$any = false;
	foreach ( uhlaka_export_readers() as $source => $reader ) {
		$count = call_user_func( $reader['found'] );
		if ( null === $count ) {
			continue;
		}
		$any = true;
		echo '<h2>' . esc_html( $reader['label'] ) . '</h2>';
		echo '<p>' . esc_html( sprintf( '%s holds %d files. The package holds them all, with their categories, who could open them and their old addresses. Import it in Uhlaka under Tools, Import.', $reader['label'], $count ) ) . '</p>';
		echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
		echo '<input type="hidden" name="action" value="uhlaka_documents_export">';
		echo '<input type="hidden" name="source" value="' . esc_attr( $source ) . '">';
		wp_nonce_field( 'uhlaka_documents_export' );
		submit_button( 'Download the package' );
		echo '</form>';
	}
	if ( ! $any ) {
		echo '<p>No documents plugin this exporter reads was found on this site (it reads WP-Filebase), so there is nothing to export.</p>';
	}
	echo '</div>';
}

add_action(
	'admin_post_uhlaka_documents_export',
	function () {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Only an administrator may export the documents.', 403 );
		}
		check_admin_referer( 'uhlaka_documents_export' );
		$readers = uhlaka_export_readers();
		$source  = isset( $_POST['source'] ) ? sanitize_key( wp_unslash( $_POST['source'] ) ) : '';
		if ( ! isset( $readers[ $source ] ) || null === call_user_func( $readers[ $source ]['found'] ) ) {
			wp_die( 'That plugin was not found on this site.', 404 );
		}
		list( $categories, $files, $folder ) = call_user_func( $readers[ $source ]['read'] );
		$zip = wp_tempnam( 'uhlaka-documents.zip' );
		try {
			uhlaka_export_package( $source, $categories, $files, $folder, home_url(), $zip );
		} catch ( RuntimeException $error ) {
			wp_die( esc_html( $error->getMessage() ) );
		}
		nocache_headers();
		header( 'Content-Type: application/zip' );
		header( 'Content-Disposition: attachment; filename="documents-' . $source . '-' . gmdate( 'Y-m-d' ) . '.zip"' );
		header( 'Content-Length: ' . filesize( $zip ) );
		readfile( $zip );
		unlink( $zip );
		exit;
	}
);
